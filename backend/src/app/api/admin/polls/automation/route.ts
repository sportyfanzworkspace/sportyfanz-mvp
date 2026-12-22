import { NextResponse } from "next/server";

import {
  requirePermission,
} from "@/lib/admin/require-admin";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import {
  POLL_AUTOMATION_SPORTS,
  POLL_AUTOMATION_LIMITS,
  isPollAutomationEnabled,
  isPollInternalImageEnabled,
  isPollGenerativeImageEnabled,
} from "@/lib/polls/ai/config";

import {
  getPollAutomationSettings,
  validatePollSettings,
  type PollAutomationSettings,
} from "@/lib/polls/ai/settings-service";

import {
  getTodayPollUsage,
} from "@/lib/polls/ai/usage-controller";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = {
  "Cache-Control": "no-store",
};

const editableFields = [
  "enabled",
  "scheduledPollsPerDay",
  "breakingPollsPerDay",
  "preMatchPollsPerDay",
  "liveMatchPollsPerDay",
  "postMatchPollsPerDay",
  "generateImages",
  "footballPriority",
  "liveMatchPriority",
  "sports",
  "maxTextRequestsPerDay",
  "maxImageRequestsPerDay",
] as const;

const booleanFields = new Set<string>([
  "enabled",
  "generateImages",
  "footballPriority",
  "liveMatchPriority",
]);

function respond(
  data: Record<string, unknown>,
  status = 200
) {
  return NextResponse.json(data, {
    status,
    headers,
  });
}

export async function GET() {
  try {
    const auth =
      await requirePermission("polls:manage");

    if (!auth.authorized) {
      return auth.response;
    }

    const settings =
      await getPollAutomationSettings();

    const usage =
      await getTodayPollUsage();

    const pool = getDiscoveryPool();

    const statistics = await pool.query(`
      SELECT
        "status",
        COUNT(*)::integer AS "count"
      FROM public.poll_generation_jobs
      WHERE "scheduleDate" =
        TO_CHAR(
          clock_timestamp()
            AT TIME ZONE 'Africa/Lagos',
          'YYYY-MM-DD'
        )
      GROUP BY "status"
      ORDER BY "status"
    `);

    const history = await pool.query(`
      SELECT
        j."id",
        j."jobKey",
        j."category",
        j."sport",
        j."status",
        j."stage",
        j."attempts",
        j."maxAttempts",
        j."scheduleDate",
        j."scheduledAt",
        j."startsAt",
        j."expiresAt",
        j."completedAt",
        j."lastErrorCode",
        j."settingsRevision",
        j."textModel",
        j."imageModel",
        p."pollId",
        p."publishedAt"
      FROM public.poll_generation_jobs j
      LEFT JOIN
        public.poll_automation_publications p
        ON p."jobId" = j."id"
      ORDER BY j."id" DESC
      LIMIT 100
    `);

    const events = await pool.query(`
      SELECT
        "id",
        "category",
        "sport",
        "eventType",
        "providerStatus",
        "priority",
        "status",
        "detectedAt",
        "eventAt",
        "expiresAt"
      FROM public.poll_event_candidates
      ORDER BY "id" DESC
      LIMIT 50
    `);

    const publications = await pool.query(`
      SELECT
        p."id",
        p."jobId",
        p."pollId",
        p."category",
        p."publicationDate",
        p."publishedAt",
        q."question",
        q."sport",
        q."source",
        q."status",
        q."endsAt"
      FROM public.poll_automation_publications p
      JOIN public.polls q
        ON q."id" = p."pollId"
      ORDER BY p."id" DESC
      LIMIT 100
    `);

    const verificationFailures =
      await pool.query(`
        SELECT
          "id",
          "jobId",
          "rejectionCode",
          "verifierModel",
          "createdAt"
        FROM public.poll_content_verifications
        WHERE "verified" = false
        ORDER BY "id" DESC
        LIMIT 50
      `);

    const publicationCounts =
      await pool.query(`
        SELECT
          "category",
          COUNT(*)::integer AS "count"
        FROM public.poll_automation_publications
        WHERE "publicationDate" =
          TO_CHAR(
            clock_timestamp()
              AT TIME ZONE 'Africa/Lagos',
            'YYYY-MM-DD'
          )
        GROUP BY "category"
        ORDER BY "category"
      `);

    const environmentEnabled =
      isPollAutomationEnabled();

    return respond({
      success: true,
      settings,
      usage,
      statistics: statistics.rows,
      jobs: history.rows,
      events: events.rows,
      publications: publications.rows,
      verificationFailures:
        verificationFailures.rows,
      publicationCounts:
        publicationCounts.rows,

      environmentEnabled,

      effectiveEnabled:
        environmentEnabled &&
        settings.enabled,

      imageEngine: {
        internalImagesEnabled:
          isPollInternalImageEnabled(),
        generativeImagesEnabled:
          isPollGenerativeImageEnabled(),
      },

      canManage:
        auth.user.staffRole === "SUPER_ADMIN",

      options: {
        sports: POLL_AUTOMATION_SPORTS,
        limits: POLL_AUTOMATION_LIMITS,
      },
    });

  } catch {
    console.error(
      "[AI Polls] Admin automation read failed."
    );

    return respond({
      error:
        "Unable to load AI Polls automation.",
    }, 500);
  }
}

export async function PATCH(request: Request) {
  try {
    const auth =
      await requirePermission("polls:manage");

    if (!auth.authorized) {
      return auth.response;
    }

    if (
      auth.user.staffRole !== "SUPER_ADMIN"
    ) {
      return respond({
        error:
          "Only a Super Admin can change AI Polls settings.",
      }, 403);
    }

    let body: Record<string, unknown>;

    try {
      const parsed: unknown =
        await request.json();

      if (
        !parsed ||
        typeof parsed !== "object" ||
        Array.isArray(parsed)
      ) {
        throw new Error("INVALID_BODY");
      }

      body = parsed as Record<string, unknown>;

    } catch {
      return respond({
        error: "Invalid request body.",
      }, 400);
    }

    const allowedFields = new Set<string>([
      ...editableFields,
      "expectedRevision",
    ]);

    if (
      Object.keys(body).some(
        key => !allowedFields.has(key)
      )
    ) {
      return respond({
        error: "Unsupported automation setting.",
      }, 400);
    }

    if (
      typeof body.expectedRevision !== "number" ||
      !Number.isSafeInteger(
        body.expectedRevision
      ) ||
      body.expectedRevision < 1
    ) {
      return respond({
        error: "A valid settings revision is required.",
      }, 400);
    }

    if (
      !editableFields.some(
        key => Object.hasOwn(body, key)
      )
    ) {
      return respond({
        error: "No settings were supplied.",
      }, 400);
    }

    for (const key of editableFields) {
      if (!Object.hasOwn(body, key)) {
        continue;
      }

      const value = body[key];

      if (key === "sports") {
        if (
          !Array.isArray(value) ||
          value.length === 0 ||
          value.length >
            POLL_AUTOMATION_SPORTS.length ||
          value.some(
            sport =>
              typeof sport !== "string" ||
              !POLL_AUTOMATION_SPORTS.some(
                allowed => allowed === sport
              )
          ) ||
          new Set(value).size !== value.length
        ) {
          return respond({
            error: "Invalid sports selection.",
          }, 400);
        }

      } else if (booleanFields.has(key)) {
        if (typeof value !== "boolean") {
          return respond({
            error: `Invalid ${key} setting.`,
          }, 400);
        }

      } else if (
        typeof value !== "number" ||
        !Number.isSafeInteger(value) ||
        value < 0
      ) {
        return respond({
          error: `Invalid ${key} setting.`,
        }, 400);
      }
    }

    await getPollAutomationSettings();

    const client =
      await getDiscoveryPool().connect();

    try {
      await client.query("BEGIN");

      const result =
        await client.query<PollAutomationSettings>(`
          SELECT *
          FROM public.poll_automation_settings
          WHERE "settingsKey" = 'GLOBAL'
          FOR UPDATE
        `);

      const current = result.rows[0];

      if (!current) {
        throw new Error("SETTINGS_NOT_FOUND");
      }

      if (
        current.revision !== body.expectedRevision
      ) {
        await client.query("ROLLBACK");

        return respond({
          error:
            "Settings have changed. Refresh and try again.",
        }, 409);
      }

      const candidate: Record<string, unknown> = {
        ...current,
      };

      for (const key of editableFields) {
        if (!Object.hasOwn(body, key)) {
          continue;
        }

        candidate[key] =
          key === "sports"
            ? JSON.stringify(body[key])
            : body[key];
      }

      const changedFields =
        editableFields.filter(
          key =>
            candidate[key] !== current[key]
        );

      if (!changedFields.length) {
        await client.query("COMMIT");

        return respond({
          success: true,
          message: "No settings changes required.",
          settings: validatePollSettings(current),
        });
      }

      candidate.revision =
        current.revision + 1;

      let validated:
        ReturnType<typeof validatePollSettings>;

      try {
        validated = validatePollSettings(
          candidate as PollAutomationSettings
        );

      } catch {
        await client.query("ROLLBACK");

        return respond({
          error:
            "One or more automation settings are invalid.",
        }, 400);
      }

      if (
        validated.enabled &&
        !current.enabled &&
        !isPollAutomationEnabled()
      ) {
        await client.query("ROLLBACK");

        return respond({
          error:
            "AI Polls is disabled in the server environment.",
        }, 409);
      }

      if (
        validated.maxTextRequestsPerDay > 40 ||
        validated.maxImageRequestsPerDay > 16
      ) {
        await client.query("ROLLBACK");

        return respond({
          error:
            "The approved daily AI allowance cannot be exceeded.",
        }, 400);
      }

      const assignments =
        editableFields.map(
          (key, index) =>
            `"${key}" = $${index + 1}`
        ).join(", ");

      const values =
        editableFields.map(
          key => candidate[key]
        );

      const adminParameter =
        values.length + 1;

      const revisionParameter =
        values.length + 2;

      await client.query(`
        UPDATE public.poll_automation_settings
        SET
          ${assignments},
          "revision" = $${revisionParameter},
          "updatedByAdminId" = $${adminParameter},
          "updatedAt" = NOW()
        WHERE "settingsKey" = 'GLOBAL'
      `, [
        ...values,
        auth.user.id,
        validated.revision,
      ]);

      // Recreate only untouched future scheduled jobs.
      // Preserve event jobs, verification records,
      // publication history and all started jobs.

      const removed = await client.query(`
        DELETE FROM public.poll_generation_jobs j
        WHERE j."category" = 'SCHEDULED'
          AND j."eventCandidateId" IS NULL
          AND j."status" = 'PENDING'
          AND j."stage" = 'PENDING'
          AND j."attempts" = 0
          AND j."startedAt" IS NULL
          AND j."generatedContent" IS NULL
          AND j."verificationData" IS NULL
          AND j."imageManifest" IS NULL
          AND j."startsAt" > clock_timestamp()
          AND NOT EXISTS (
            SELECT 1
            FROM public.poll_automation_publications p
            WHERE p."jobId" = j."id"
          )
          AND NOT EXISTS (
            SELECT 1
            FROM public.poll_content_verifications v
            WHERE v."jobId" = j."id"
          )
      `);

      await client.query("COMMIT");

      return respond({
        success: true,
        message:
          "AI Polls automation settings updated.",
        settings: validated,
        rescheduledPendingJobs:
          removed.rowCount ?? 0,
      });

    } catch (error) {
      await client.query("ROLLBACK")
        .catch(() => {});

      throw error;

    } finally {
      client.release();
    }

  } catch {
    console.error(
      "[AI Polls] Admin settings update failed."
    );

    return respond({
      error:
        "Unable to update AI Polls settings.",
    }, 500);
  }
}
