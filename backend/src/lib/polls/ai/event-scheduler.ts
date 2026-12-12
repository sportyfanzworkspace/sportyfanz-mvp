import "server-only";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import {
  isPollAutomationEnabled,
  POLL_AUTOMATION_LIMITS,
} from "./config";

import {
  ensurePollSettings,
  validatePollSettings,
  getPollSettingsSnapshot,
  POLL_SETTINGS_KEY,
  type PollAutomationSettings,
} from "./settings-service";

import type {
  PollEventCategory,
} from "./event-candidate-service";

const CATEGORY_LIMIT_FIELDS = {
  BREAKING_NEWS: "breakingPollsPerDay",
  PRE_MATCH: "preMatchPollsPerDay",
  LIVE_MATCH: "liveMatchPollsPerDay",
  POST_MATCH: "postMatchPollsPerDay",
} as const;

type Candidate = {
  id: number;
  eventKey: string;
  category: PollEventCategory;
  sport: string;
  fixtureProvider: string | null;
  fixtureId: string | null;
  competitionId: string | null;
  priority: number;
};

export async function schedulePollEventJobs() {
  if (!isPollAutomationEnabled()) {
    return {
      enabled: false,
      createdJobs: 0,
      expiredCandidates: 0,
      reconciledCandidates: 0,
    };
  }

  await ensurePollSettings();

  const client =
    await getDiscoveryPool().connect();

  try {
    await client.query("BEGIN");

    const settingsResult =
      await client.query<PollAutomationSettings>(`
        SELECT *
        FROM public.poll_automation_settings
        WHERE "settingsKey" = $1
        FOR UPDATE
      `, [POLL_SETTINGS_KEY]);

    const rawSettings = settingsResult.rows[0];

    if (!rawSettings) {
      throw new Error("POLL_SETTINGS_NOT_FOUND");
    }

    const settings =
      validatePollSettings(rawSettings);

    if (!settings.enabled) {
      await client.query("COMMIT");

      return {
        enabled: false,
        createdJobs: 0,
        expiredCandidates: 0,
        reconciledCandidates: 0,
      };
    }

    const snapshot =
      getPollSettingsSnapshot(settings);

    // Reconcile terminal generation jobs without
    // reopening previously published events.
    const reconciled = await client.query(`
      UPDATE public.poll_event_candidates e
      SET
        "status" = CASE
          WHEN e."expiresAt" <= clock_timestamp()
            THEN 'EXPIRED'
          ELSE 'REJECTED'
        END,
        "updatedAt" = NOW()
      WHERE e."status" = 'QUEUED'
        AND EXISTS (
          SELECT 1
          FROM public.poll_generation_jobs j
          WHERE j."eventCandidateId" = e."id"
            AND j."status" IN (
              'FAILED', 'CANCELLED'
            )
        )
        AND NOT EXISTS (
          SELECT 1
          FROM public.poll_generation_jobs j
          WHERE j."eventCandidateId" = e."id"
            AND j."status" IN (
              'PENDING', 'RUNNING',
              'RETRY', 'COMPLETED'
            )
        )
    `);

    const expired = await client.query(`
      UPDATE public.poll_event_candidates
      SET
        "status" = 'EXPIRED',
        "updatedAt" = NOW()
      WHERE "status" = 'PENDING'
        AND "expiresAt" <= clock_timestamp()
    `);

    const clock = await client.query<{
      scheduleDate: string;
    }>(`
      SELECT to_char(
        clock_timestamp()
          AT TIME ZONE 'Africa/Lagos',
        'YYYY-MM-DD'
      ) AS "scheduleDate"
    `);

    const scheduleDate =
      clock.rows[0].scheduleDate;

    // Reserve only unused daily slots.
    // Failed jobs retain their slots to prevent
    // uncontrolled generation attempts.
    const usage = await client.query<{
      category: string;
      count: number;
      maxSlot: number;
    }>(`
      SELECT
        "category",
        COUNT(*)::integer AS "count",
        MAX("scheduleSlot") AS "maxSlot"
      FROM public.poll_generation_jobs
      WHERE "scheduleDate" = $1
      GROUP BY "category"
    `, [scheduleDate]);

    const used = new Map(
      usage.rows.map(row => [
        row.category,
        {
          count: row.count,
          maxSlot: row.maxSlot,
        },
      ])
    );

    let totalJobs = usage.rows.reduce(
      (sum, row) => sum + row.count,
      0
    );

    const eligibleCategories =
      Object.entries(CATEGORY_LIMIT_FIELDS)
        .filter(([category, field]) =>
          (used.get(category)?.count ?? 0) <
            settings[field]
        )
        .map(([category]) => category);

    const candidates =
      await client.query<Candidate>(`
        SELECT
          e."id",
          e."eventKey",
          e."category",
          e."sport",
          e."fixtureProvider",
          e."fixtureId",
          e."competitionId",
          e."priority"
        FROM public.poll_event_candidates e
        WHERE e."status" = 'PENDING'
          AND e."expiresAt" >
            clock_timestamp() + INTERVAL '2 minutes'
          AND e."sport" = ANY($1::text[])
          AND e."category" = ANY($2::text[])
          AND NOT EXISTS (
            SELECT 1
            FROM public.poll_generation_jobs j
            WHERE j."eventCandidateId" = e."id"
          )
        ORDER BY
          e."priority" DESC,
          e."detectedAt" ASC,
          e."id" ASC
        LIMIT 100
        FOR UPDATE OF e SKIP LOCKED
      `, [settings.sports, eligibleCategories]);

    let createdJobs = 0;

    for (const candidate of candidates.rows) {
      if (
        totalJobs >=
          POLL_AUTOMATION_LIMITS.totalPollsPerDay
      ) {
        break;
      }

      const field =
        CATEGORY_LIMIT_FIELDS[candidate.category];

      if (!field) continue;

      const limit = settings[field];

      const categoryUsage =
        used.get(candidate.category) ?? {
          count: 0,
          maxSlot: 0,
        };

      if (categoryUsage.count >= limit) {
        continue;
      }

      const slot = categoryUsage.maxSlot + 1;

      const inserted = await client.query(`
        WITH stamp AS (
          SELECT clock_timestamp() AS ts
        )
        INSERT INTO public.poll_generation_jobs (
          "jobKey",
          "category",
          "scheduleDate",
          "scheduleSlot",
          "settingsRevision",
          "settingsSnapshot",
          "eventCandidateId",
          "sport",
          "fixtureProvider",
          "fixtureId",
          "competitionId",
          "status",
          "stage",
          "priority",
          "maxAttempts",
          "scheduledAt",
          "startsAt",
          "expiresAt",
          "updatedAt"
        )
        SELECT
          $1,
          e."category",
          $2,
          $3,
          $4,
          $5,
          e."id",
          e."sport",
          e."fixtureProvider",
          e."fixtureId",
          e."competitionId",
          'PENDING',
          'PENDING',
          e."priority",
          $6,
          stamp.ts,
          stamp.ts,
          LEAST(
            e."expiresAt",
            (
              ($2::text::date + 1)::timestamp
              AT TIME ZONE 'Africa/Lagos'
            )
          ),
          NOW()
        FROM public.poll_event_candidates e
        CROSS JOIN stamp
        WHERE e."id" = $7
          AND e."status" = 'PENDING'
          AND e."expiresAt" >
            stamp.ts + INTERVAL '2 minutes'
          AND to_char(
            stamp.ts AT TIME ZONE 'Africa/Lagos',
            'YYYY-MM-DD'
          ) = $2
          AND (
            ($2::text::date + 1)::timestamp
            AT TIME ZONE 'Africa/Lagos'
          ) > stamp.ts + INTERVAL '2 minutes'
        ON CONFLICT DO NOTHING
      `, [
        `poll:event:${candidate.id}`,
        scheduleDate,
        slot,
        snapshot.revision,
        JSON.stringify(snapshot),
        POLL_AUTOMATION_LIMITS.maxAttempts,
        candidate.id,
      ]);

      if (inserted.rowCount !== 1) {
        continue;
      }

      const queued = await client.query(`
        UPDATE public.poll_event_candidates
        SET
          "status" = 'QUEUED',
          "updatedAt" = NOW()
        WHERE "id" = $1
          AND "status" = 'PENDING'
      `, [candidate.id]);

      if (queued.rowCount !== 1) {
        throw new Error(
          "POLL_EVENT_QUEUE_TRANSITION_FAILED"
        );
      }

      used.set(candidate.category, {
        count: categoryUsage.count + 1,
        maxSlot: slot,
      });

      createdJobs += 1;
      totalJobs += 1;
    }

    await client.query("COMMIT");

    return {
      enabled: true,
      scheduleDate,
      createdJobs,
      expiredCandidates: expired.rowCount ?? 0,
      reconciledCandidates:
        reconciled.rowCount ?? 0,
    };

  } catch (error) {
    await client.query("ROLLBACK")
      .catch(() => {});

    throw error;

  } finally {
    client.release();
  }
}
