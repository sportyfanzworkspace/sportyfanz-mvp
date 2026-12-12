import "server-only";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import {
  isPollAutomationEnabled,
  POLL_AUTOMATION_LIMITS,
  POLL_SCHEDULE_MINUTES,
  POLL_PREPARATION_MINUTES,
} from "./config";

import {
  ensurePollSettings,
  validatePollSettings,
  getPollSettingsSnapshot,
  POLL_SETTINGS_KEY,
  type PollAutomationSettings,
} from "./settings-service";

export const POLL_SCHEDULE_GRACE_MINUTES = 30;

export const POLL_SCHEDULED_JOB_PRIORITY = 100;

export async function scheduleDailyPollJobs() {
  if (!isPollAutomationEnabled()) {
    return {
      enabled: false,
      scheduleDate: null,
      createdJobs: 0,
    };
  }

  await ensurePollSettings();

  const client =
    await getDiscoveryPool().connect();

  try {
    await client.query("BEGIN");

    // The settings row serializes scheduling
    // with other Polls scheduling operations.
    const result =
      await client.query<PollAutomationSettings>(`
        SELECT *
        FROM public.poll_automation_settings
        WHERE "settingsKey" = $1
        FOR UPDATE
      `, [POLL_SETTINGS_KEY]);

    const rawSettings = result.rows[0];

    if (!rawSettings) {
      throw new Error("POLL_SETTINGS_NOT_FOUND");
    }

    const settings =
      validatePollSettings(rawSettings);

    if (!settings.enabled) {
      await client.query("COMMIT");

      return {
        enabled: false,
        scheduleDate: null,
        createdJobs: 0,
      };
    }

    const snapshot =
      getPollSettingsSnapshot(settings);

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

    const scheduleMinutes =
      POLL_SCHEDULE_MINUTES.slice(
        0,
        settings.scheduledPollsPerDay
      );

    let createdJobs = 0;

    for (
      const [index, minute]
      of scheduleMinutes.entries()
    ) {
      const scheduleSlot = index + 1;

      const jobKey = [
        "poll",
        "scheduled",
        scheduleDate,
        scheduleSlot,
      ].join(":");

      const inserted = await client.query(`
        WITH target AS (
          SELECT (
            $1::text::date::timestamp
            + make_interval(mins => $2::integer)
          ) AT TIME ZONE 'Africa/Lagos'
            AS "startsAt"
        ),
        schedule AS (
          SELECT
            "startsAt",
            "startsAt"
              + make_interval(
                  mins => $3::integer
                ) AS "expiresAt",
            "startsAt"
              - make_interval(
                  mins => $4::integer
                ) AS "prepareAt"
          FROM target
        )
        INSERT INTO public.poll_generation_jobs (
          "jobKey",
          "category",
          "scheduleDate",
          "scheduleSlot",
          "settingsRevision",
          "settingsSnapshot",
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
          $5,
          'SCHEDULED',
          $1,
          $6,
          $7,
          $8,
          'PENDING',
          'PENDING',
          $9,
          $10,
          GREATEST(
            "prepareAt",
            clock_timestamp()
          ),
          "startsAt",
          "expiresAt",
          NOW()
        FROM schedule
        WHERE "startsAt" > clock_timestamp()
          AND to_char(
            clock_timestamp()
              AT TIME ZONE 'Africa/Lagos',
            'YYYY-MM-DD'
          ) = $1
        ON CONFLICT DO NOTHING
      `, [
        scheduleDate,
        minute,
        POLL_SCHEDULE_GRACE_MINUTES,
        POLL_PREPARATION_MINUTES,
        jobKey,
        scheduleSlot,
        snapshot.revision,
        JSON.stringify(snapshot),
        POLL_SCHEDULED_JOB_PRIORITY,
        POLL_AUTOMATION_LIMITS.maxAttempts,
      ]);

      createdJobs += inserted.rowCount ?? 0;
    }

    await client.query("COMMIT");

    return {
      enabled: true,
      scheduleDate,
      createdJobs,
    };

  } catch (error) {
    await client.query("ROLLBACK")
      .catch(() => {});

    throw error;

  } finally {
    client.release();
  }
}
