import { NextResponse } from "next/server";

import {
  getHybridImageConfig,
} from "@/lib/trivia/ai/hybrid-image-config";


import {
  requirePermission,
} from "@/lib/admin/require-admin";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import {
  AI_TRIVIA_SPORTS,
  AI_TRIVIA_DIFFICULTIES,
  AI_TRIVIA_LIMITS,
  isAITriviaEnabled,
} from "@/lib/trivia/ai/config";

import {
  getTriviaAutomationSettings,
  validateTriviaSettings,
  type TriviaAutomationSettings,
} from "@/lib/trivia/ai/settings-service";

import {
  getTodayTriviaUsage,
} from "@/lib/trivia/ai/usage-controller";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const headers = {
  "Cache-Control": "no-store",
};

const editableFields = [
  "enabled",
  "singleQuestionsPerDay",
  "multipleQuizzesPerDay",
  "questionsPerQuiz",
  "singleDurationSeconds",
  "quizDurationSeconds",
  "singleQuestionReward",
  "multipleQuizTotalReward",
  "publicationHours",
  "generateImages",
  "sports",
  "difficulties",
  "maxTextRequestsPerDay",
  "maxImageRequestsPerDay",
] as const;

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
      await requirePermission("trivia:manage");

    if (!auth.authorized) {
      return auth.response;
    }

    const settings =
      await getTriviaAutomationSettings();

    const usage =
      await getTodayTriviaUsage();

    const pool = getDiscoveryPool();

    const [statistics, history] =
      await Promise.all([
        pool.query(`
          SELECT
            "status",
            COUNT(*)::integer AS "count"
          FROM public.trivia_generation_jobs
          GROUP BY "status"
          ORDER BY "status"
        `),

        pool.query(`
          SELECT
            j."id",
            j."jobKey",
            j."format",
            j."questionCount",
            j."status",
            j."stage",
            j."attempts",
            j."maxAttempts",
            j."scheduleDate",
            j."scheduledAt",
            j."startsAt",
            j."endsAt",
            j."completedAt",
            j."lastErrorCode",
            j."settingsRevision",
            p."questionId",
            p."quizId",
            p."publishedAt"
          FROM public.trivia_generation_jobs j
          LEFT JOIN
            public.trivia_automation_publications p
            ON p."jobId" = j."id"
          ORDER BY j."id" DESC
          LIMIT 100
        `),
      ]);

    return respond({
      success: true,
      settings,
      usage,
      statistics: statistics.rows,
      jobs: history.rows,

      environmentEnabled:
        isAITriviaEnabled(),
      imageEngine: {
        mode: getHybridImageConfig().mode,
        realImagesEnabled:
          getHybridImageConfig().realImagesEnabled &&
          process.env.AI_TRIVIA_REAL_IMAGE_PUBLICATION_ENABLED
            === "true",
        internalImagesEnabled:
          getHybridImageConfig().internalImagesEnabled,
        generativeImagesEnabled:
          getHybridImageConfig().generativeImagesEnabled,
      },

      canManage:
        auth.user.staffRole === "SUPER_ADMIN",

      options: {
        sports: AI_TRIVIA_SPORTS,
        difficulties: AI_TRIVIA_DIFFICULTIES,
        limits: AI_TRIVIA_LIMITS,
      },
    });

  } catch {
    console.error(
      "[AI Trivia] Admin automation read failed."
    );

    return respond({
      error:
        "Unable to load AI Trivia automation.",
    }, 500);
  }
}

export async function PATCH(request: Request) {
  try {
    const auth =
      await requirePermission("trivia:manage");

    if (!auth.authorized) {
      return auth.response;
    }

    if (auth.user.staffRole !== "SUPER_ADMIN") {
      return respond({
        error:
          "Only a Super Admin can change AI automation settings.",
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

      body =
        parsed as Record<string, unknown>;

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
        (key) => !allowedFields.has(key)
      )
    ) {
      return respond({
        error: "Unsupported automation setting.",
      }, 400);
    }

    if (
      typeof body.expectedRevision !== "number" ||
      !Number.isSafeInteger(body.expectedRevision) ||
      body.expectedRevision < 1
    ) {
      return respond({
        error: "A valid settings revision is required.",
      }, 400);
    }

    if (
      !editableFields.some(
        (key) => Object.hasOwn(body, key)
      )
    ) {
      return respond({
        error: "No settings were supplied.",
      }, 400);
    }

    await getTriviaAutomationSettings();

    const client =
      await getDiscoveryPool().connect();

    try {
      await client.query("BEGIN");

      const result =
        await client.query<TriviaAutomationSettings>(`
          SELECT *
          FROM public.trivia_automation_settings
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

        if (
          key === "sports" ||
          key === "difficulties"
        ) {
          if (!Array.isArray(body[key])) {
            await client.query("ROLLBACK");

            return respond({
              error: `Invalid ${key} selection.`,
            }, 400);
          }

          candidate[key] =
            JSON.stringify(body[key]);

        } else {
          candidate[key] = body[key];
        }
      }

      candidate.revision =
        current.revision + 1;

      let validated:
        ReturnType<typeof validateTriviaSettings>;

      try {
        validated = validateTriviaSettings(
          candidate as TriviaAutomationSettings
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
        !isAITriviaEnabled()
      ) {
        await client.query("ROLLBACK");

        return respond({
          error:
            "AI Trivia is disabled in the server environment.",
        }, 409);
      }

      const values = editableFields.map(
        (key) => candidate[key]
      );

      const assignments =
        editableFields.map(
          (key, index) =>
            `"${key}" = $${index + 1}`
        ).join(", ");

      const adminParameter =
        values.length + 1;

      const revisionParameter =
        values.length + 2;

      await client.query(`
        UPDATE public.trivia_automation_settings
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

      // Remove only untouched, unpublished jobs.
      // This frees their unique schedule slots so
      // the scheduler can recreate them safely.
      // Preserve all jobs containing generation
      // progress, publication or failure history.

      const removed = await client.query(`
        DELETE FROM public.trivia_generation_jobs j
        WHERE j."status" = 'PENDING'
          AND j."stage" = 'PENDING'
          AND j."attempts" = 0
          AND j."startedAt" IS NULL
          AND j."generatedContent" IS NULL
          AND j."verificationData" IS NULL
          AND j."imageManifest" IS NULL
          AND j."startsAt" > clock_timestamp()
          AND NOT EXISTS (
            SELECT 1
            FROM public.trivia_automation_publications p
            WHERE p."jobId" = j."id"
          )
          AND NOT EXISTS (
            SELECT 1
            FROM public.trivia_question_verifications v
            WHERE v."jobId" = j."id"
          )
      `);

      await client.query("COMMIT");

      return respond({
        success: true,
        message:
          "AI Trivia automation settings updated.",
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
      "[AI Trivia] Admin settings update failed."
    );

    return respond({
      error:
        "Unable to update AI Trivia settings.",
    }, 500);
  }
}
