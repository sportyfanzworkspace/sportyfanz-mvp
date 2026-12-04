import "server-only";

import {
  getTriviaBudgetContext,
} from "./request-budget-context";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import {
  AI_TRIVIA_LIMITS,
  isAITriviaEnabled,
} from "./config";

export type TriviaRequestKind =
  | "TEXT"
  | "IMAGE";

export type TriviaUsageReservation = {
  usageDate: string;
  kind: TriviaRequestKind;
  requestNumber: number;
  dailyLimit: number;
};

export class TriviaUsageError extends Error {
  constructor(
    public readonly code: string
  ) {
    super(code);
    this.name = "TriviaUsageError";
  }
}

type SettingsRow = {
  enabled: boolean;
  timezone: string;
  maxTextRequestsPerDay: number;
  maxImageRequestsPerDay: number;
};

type UsageRow = {
  usageDate: string;
  textRequests: number;
  imageRequests: number;
  textTokens: number;
  imageTokens: number;
  successfulTextRequests: number;
  successfulImageRequests: number;
};

const SETTINGS_KEY = "GLOBAL";
const TIMEZONE = "Africa/Lagos";

function validateKind(
  kind: TriviaRequestKind
): void {
  if (
    kind !== "TEXT" &&
    kind !== "IMAGE"
  ) {
    throw new TriviaUsageError(
      "INVALID_REQUEST_KIND"
    );
  }
}

export async function reserveTriviaUsage(
  kind: TriviaRequestKind
): Promise<TriviaUsageReservation> {
  validateKind(kind);

  if (!isAITriviaEnabled()) {
    throw new TriviaUsageError(
      "AUTOMATION_DISABLED"
    );
  }

  const client =
    await getDiscoveryPool().connect();

  try {
    await client.query("BEGIN");

    const settingsResult =
      await client.query<SettingsRow>(`
        SELECT
          "enabled",
          "timezone",
          "maxTextRequestsPerDay",
          "maxImageRequestsPerDay"
        FROM public.trivia_automation_settings
        WHERE "settingsKey" = $1
        FOR UPDATE
      `, [SETTINGS_KEY]);

    const settings =
      settingsResult.rows[0];

    if (!settings?.enabled) {
      throw new TriviaUsageError(
        "AUTOMATION_DISABLED"
      );
    }

    if (settings.timezone !== TIMEZONE) {
      throw new TriviaUsageError(
        "INVALID_AUTOMATION_TIMEZONE"
      );
    }

    const configuredLimit =
      kind === "TEXT"
        ? settings.maxTextRequestsPerDay
        : settings.maxImageRequestsPerDay;

    const hardLimit =
      kind === "TEXT"
        ? AI_TRIVIA_LIMITS.maxTextRequestsPerDay
        : AI_TRIVIA_LIMITS.maxImageRequestsPerDay;

    if (
      !Number.isSafeInteger(configuredLimit) ||
      configuredLimit < 0 ||
      configuredLimit > hardLimit
    ) {
      throw new TriviaUsageError(
        "INVALID_DAILY_LIMIT"
      );
    }

    const dateResult =
      await client.query<{
        usageDate: string;
      }>(`
        SELECT to_char(
          clock_timestamp() AT TIME ZONE $1,
          'YYYY-MM-DD'
        ) AS "usageDate"
      `, [TIMEZONE]);

    const usageDate =
      dateResult.rows[0].usageDate;

    await client.query(`
      INSERT INTO public.trivia_automation_usage (
        "usageDate",
        "updatedAt"
      )
      VALUES ($1, NOW())
      ON CONFLICT ("usageDate") DO NOTHING
    `, [usageDate]);


    // The settings row is already locked by this
    // transaction. Budget inspection and reservation
    // therefore share the existing serialization guard.
    let effectiveLimit = configuredLimit;

    const context = getTriviaBudgetContext();

    if (context) {
      const ownership = await client.query(`
        SELECT "id"
        FROM public.trivia_generation_jobs
        WHERE "id" = $1
          AND "lockToken" = $2
          AND "status" = 'RUNNING'
          AND "lockExpiresAt" > clock_timestamp()
          AND "startsAt" > clock_timestamp()
        FOR UPDATE
      `, [
        context.jobId,
        context.lockToken,
      ]);

      if (ownership.rowCount !== 1) {
        throw new TriviaUsageError(
          "JOB_LEASE_LOST_OR_DISABLED"
        );
      }

      if (kind === "TEXT") {
        const pending = await client.query<{
          id: number;
          questionCount: number;
          generatedContent: string | null;
          verificationData: string | null;
        }>(`
          SELECT
            "id",
            "questionCount",
            "generatedContent",
            "verificationData"
          FROM public.trivia_generation_jobs
          WHERE "scheduleDate" = $1
            AND "status" IN (
              'PENDING', 'RETRY', 'RUNNING'
            )
            AND "startsAt" > clock_timestamp()
            AND (
              "attempts" < "maxAttempts"
              OR "status" = 'RUNNING'
            )
            AND (
              "id" <> $2
              OR $3::boolean
            )
        `, [
          usageDate,
          context.jobId,
          context.purpose === "OPTIONAL",
        ]);

        let protectedRequests = 0;

        for (const job of pending.rows) {
          let verifiedCount = 0;
          let generated = false;

          try {
            const content = job.generatedContent
              ? JSON.parse(job.generatedContent)
              : null;

            generated =
              Array.isArray(content?.questions) &&
              content.questions.length ===
                job.questionCount;

            if (generated && job.verificationData) {
              const verifications =
                JSON.parse(job.verificationData);

              if (Array.isArray(verifications)) {
                for (
                  let index = 0;
                  index < Math.min(
                    verifications.length,
                    job.questionCount
                  );
                  index++
                ) {
                  const item = verifications[index];

                  if (
                    item?.verified !== true ||
                    item.questionOrder !== index + 1
                  ) {
                    break;
                  }

                  verifiedCount++;
                }
              }
            }
          } catch {
            generated = false;
            verifiedCount = 0;
          }

          protectedRequests +=
            (generated ? 0 : 1) +
            Math.max(
              0,
              job.questionCount - verifiedCount
            );
        }

        effectiveLimit = Math.max(
          0,
          configuredLimit - protectedRequests
        );
      }
    }

    const requestColumn =
      kind === "TEXT"
        ? '"textRequests"'
        : '"imageRequests"';

    const result =
      await client.query<{
        requestNumber: number;
      }>(`
        UPDATE public.trivia_automation_usage
        SET
          ${requestColumn} =
            ${requestColumn} + 1,
          "updatedAt" = NOW()
        WHERE
          "usageDate" = $1
          AND ${requestColumn} < $2
        RETURNING
          ${requestColumn} AS "requestNumber"
      `, [
        usageDate,
        effectiveLimit,
      ]);

    if (result.rowCount !== 1) {
      throw new TriviaUsageError(
        kind === "TEXT"
          ? effectiveLimit < configuredLimit
            ? "TRIVIA_TEXT_BUDGET_PROTECTED"
            : "DAILY_TEXT_LIMIT_REACHED"
          : "DAILY_IMAGE_LIMIT_REACHED"
      );
    }

    await client.query("COMMIT");

    return {
      usageDate,
      kind,
      requestNumber:
        result.rows[0].requestNumber,
      dailyLimit: configuredLimit,
    };

  } catch (error) {
    await client.query("ROLLBACK")
      .catch(() => {});

    throw error;

  } finally {
    client.release();
  }
}

export async function recordTriviaUsageSuccess(
  reservation: TriviaUsageReservation,
  totalTokens: number | null
): Promise<void> {
  validateKind(reservation.kind);

  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(
      reservation.usageDate
    ) ||
    !Number.isSafeInteger(
      reservation.requestNumber
    ) ||
    reservation.requestNumber < 1
  ) {
    throw new TriviaUsageError(
      "INVALID_USAGE_RESERVATION"
    );
  }

  const tokens =
    totalTokens === null
      ? 0
      : totalTokens;

  if (
    !Number.isSafeInteger(tokens) ||
    tokens < 0 ||
    tokens > 2147483647
  ) {
    throw new TriviaUsageError(
      "INVALID_TOKEN_COUNT"
    );
  }

  const isText =
    reservation.kind === "TEXT";

  const successColumn =
    isText
      ? '"successfulTextRequests"'
      : '"successfulImageRequests"';

  const requestColumn =
    isText
      ? '"textRequests"'
      : '"imageRequests"';

  const tokenColumn =
    isText
      ? '"textTokens"'
      : '"imageTokens"';

  const client =
    await getDiscoveryPool().connect();

  try {
    await client.query("BEGIN");

    // Serialize completion accounting for
    // reservations belonging to the same day.
    const usage = await client.query<{
      requestCount: number;
    }>(`
      SELECT
        ${requestColumn} AS "requestCount"
      FROM public.trivia_automation_usage
      WHERE "usageDate" = $1
      FOR UPDATE
    `, [reservation.usageDate]);

    if (
      !usage.rows[0] ||
      usage.rows[0].requestCount <
        reservation.requestNumber
    ) {
      throw new TriviaUsageError(
        "INVALID_USAGE_RESERVATION"
      );
    }

    const inserted = await client.query(`
      INSERT INTO
        public.trivia_automation_request_successes (
          "usageDate",
          "kind",
          "requestNumber",
          "totalTokens"
        )
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (
        "usageDate",
        "kind",
        "requestNumber"
      ) DO NOTHING
      RETURNING "requestNumber"
    `, [
      reservation.usageDate,
      reservation.kind,
      reservation.requestNumber,
      tokens,
    ]);

    if (inserted.rowCount === 0) {
      // This reservation was already accounted
      // for. Do not increment any counters.
      await client.query("COMMIT");
      return;
    }

    const result = await client.query(`
      UPDATE public.trivia_automation_usage
      SET
        ${successColumn} =
          ${successColumn} + 1,
        ${tokenColumn} =
          ${tokenColumn} + $2,
        "updatedAt" = NOW()
      WHERE
        "usageDate" = $1
        AND ${successColumn} < ${requestColumn}
        AND ${requestColumn} >= $3
        AND ${tokenColumn} <= 2147483647 - $2
    `, [
      reservation.usageDate,
      tokens,
      reservation.requestNumber,
    ]);

    if (result.rowCount !== 1) {
      throw new TriviaUsageError(
        "USAGE_RECORD_UPDATE_FAILED"
      );
    }

    await client.query("COMMIT");

  } catch (error) {
    await client.query("ROLLBACK")
      .catch(() => {});

    throw error;

  } finally {
    client.release();
  }
}

export async function getTodayTriviaUsage():
  Promise<UsageRow> {
  const result =
    await getDiscoveryPool().query<UsageRow>(`
      WITH today AS (
        SELECT to_char(
          clock_timestamp() AT TIME ZONE $1,
          'YYYY-MM-DD'
        ) AS "usageDate"
      )
      SELECT
        today."usageDate",
        COALESCE(u."textRequests", 0)
          AS "textRequests",
        COALESCE(u."imageRequests", 0)
          AS "imageRequests",
        COALESCE(u."textTokens", 0)
          AS "textTokens",
        COALESCE(u."imageTokens", 0)
          AS "imageTokens",
        COALESCE(u."successfulTextRequests", 0)
          AS "successfulTextRequests",
        COALESCE(u."successfulImageRequests", 0)
          AS "successfulImageRequests"
      FROM today
      LEFT JOIN public.trivia_automation_usage u
        ON u."usageDate" = today."usageDate"
    `, [TIMEZONE]);

  return result.rows[0];
}

export async function withTriviaUsage<
  T extends {
    totalTokens: number | null;
  }
>(
  kind: TriviaRequestKind,
  operation: () => Promise<T>
): Promise<T> {
  const reservation =
    await reserveTriviaUsage(kind);

  // Failed or interrupted requests are never
  // refunded because the provider may have
  // already processed and billed the request.
  const result = await operation();

  try {
    await recordTriviaUsageSuccess(
      reservation,
      result.totalTokens
    );
  } catch {
    // The request reservation remains charged
    // against the persistent daily budget.
    // Do not regenerate successful content solely
    // because success telemetry could not be saved.
    console.error(
      "[AI Trivia] Usage success accounting failed",
      {
        usageDate: reservation.usageDate,
        kind: reservation.kind,
        requestNumber: reservation.requestNumber,
      }
    );
  }

  return result;
}
