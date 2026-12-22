import "server-only";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import {
  POLL_AUTOMATION_LIMITS,
  isPollAutomationEnabled,
} from "./config";

import type { PollUsageKind } from "./types";

export type PollRequestKind = PollUsageKind;

export type PollRequestPriority =
  | "ESSENTIAL"
  | "OPTIONAL";

// Conservative initial protection for core
// generation and editorial verification.
export const POLL_ESSENTIAL_TEXT_RESERVE =
  POLL_AUTOMATION_LIMITS.totalPollsPerDay * 2;

export function getPollReservationLimit(
  kind: PollRequestKind,
  configuredLimit: number,
  priority: PollRequestPriority,
  completedCorePolls: number = 0
): number {
  if (
    priority !== "ESSENTIAL" &&
    priority !== "OPTIONAL"
  ) {
    throw new PollUsageError(
      "INVALID_REQUEST_PRIORITY"
    );
  }

  if (
    kind === "TEXT" &&
    priority === "OPTIONAL"
  ) {
    if (
      !Number.isSafeInteger(completedCorePolls) ||
      completedCorePolls < 0 ||
      completedCorePolls >
        POLL_AUTOMATION_LIMITS.totalPollsPerDay
    ) {
      throw new PollUsageError(
        "INVALID_COMPLETED_CORE_POLLS"
      );
    }

    const remainingEssentialReserve =
      Math.max(
        0,
        POLL_ESSENTIAL_TEXT_RESERVE -
          completedCorePolls * 2
      );

    return Math.max(
      0,
      configuredLimit -
        remainingEssentialReserve
    );
  }

  return configuredLimit;
}

export type PollUsageReservation = {
  usageDate: string;
  kind: PollRequestKind;
  requestNumber: number;
  dailyLimit: number;
};

export class PollUsageError extends Error {
  constructor(
    public readonly code: string
  ) {
    super(code);
    this.name = "PollUsageError";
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
  kind: PollRequestKind
): void {
  if (
    kind !== "TEXT" &&
    kind !== "IMAGE"
  ) {
    throw new PollUsageError(
      "INVALID_REQUEST_KIND"
    );
  }
}

export async function reservePollUsage(
  kind: PollRequestKind,
  priority: PollRequestPriority = "ESSENTIAL"
): Promise<PollUsageReservation> {
  validateKind(kind);

  if (
    priority !== "ESSENTIAL" &&
    priority !== "OPTIONAL"
  ) {
    throw new PollUsageError(
      "INVALID_REQUEST_PRIORITY"
    );
  }

  if (!isPollAutomationEnabled()) {
    throw new PollUsageError(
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
        FROM public.poll_automation_settings
        WHERE "settingsKey" = $1
        FOR UPDATE
      `, [SETTINGS_KEY]);

    const settings =
      settingsResult.rows[0];

    if (!settings?.enabled) {
      throw new PollUsageError(
        "AUTOMATION_DISABLED"
      );
    }

    if (settings.timezone !== TIMEZONE) {
      throw new PollUsageError(
        "INVALID_AUTOMATION_TIMEZONE"
      );
    }

    const configuredLimit =
      kind === "TEXT"
        ? settings.maxTextRequestsPerDay
        : settings.maxImageRequestsPerDay;

    const hardLimit =
      kind === "TEXT"
        ? POLL_AUTOMATION_LIMITS.maxTextRequestsPerDay
        : POLL_AUTOMATION_LIMITS.maxImageRequestsPerDay;

    if (
      !Number.isSafeInteger(configuredLimit) ||
      configuredLimit < 0 ||
      configuredLimit > hardLimit
    ) {
      throw new PollUsageError(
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

    let completedCorePolls = 0;

    if (
      kind === "TEXT" &&
      priority === "OPTIONAL"
    ) {
      // Count only successfully published jobs
      // belonging to the current Lagos schedule date.
      // The settings row remains transactionally locked.
      const completed = await client.query<{
        completedCorePolls: number;
      }>(`
        SELECT COUNT(DISTINCT p."jobId")::integer
          AS "completedCorePolls"
        FROM public.poll_automation_publications p
        INNER JOIN public.poll_generation_jobs j
          ON j."id" = p."jobId"
        WHERE p."publicationDate" = $1
          AND j."scheduleDate" = $1
          AND j."status" = 'COMPLETED'
          AND j."stage" = 'PUBLISHED'
          AND j."completedAt" IS NOT NULL
          AND to_char(
            j."completedAt"
              AT TIME ZONE 'Africa/Lagos',
            'YYYY-MM-DD'
          ) = $1
      `, [usageDate]);

      completedCorePolls =
        completed.rows[0].completedCorePolls;
    }

    const reservationLimit =
      getPollReservationLimit(
        kind,
        configuredLimit,
        priority,
        completedCorePolls
      );

    await client.query(`
      INSERT INTO public.poll_automation_usage (
        "usageDate",
        "updatedAt"
      )
      VALUES ($1, NOW())
      ON CONFLICT ("usageDate") DO NOTHING
    `, [usageDate]);

    const requestColumn =
      kind === "TEXT"
        ? '"textRequests"'
        : '"imageRequests"';

    const result =
      await client.query<{
        requestNumber: number;
      }>(`
        UPDATE public.poll_automation_usage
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
        reservationLimit,
      ]);

    if (result.rowCount !== 1) {
      if (
        kind === "TEXT" &&
        priority === "OPTIONAL"
      ) {
        throw new PollUsageError(
          "OPTIONAL_TEXT_BUDGET_UNAVAILABLE"
        );
      }

      throw new PollUsageError(
        kind === "TEXT"
          ? "DAILY_TEXT_LIMIT_REACHED"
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

export async function recordPollUsageSuccess(
  reservation: PollUsageReservation,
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
    throw new PollUsageError(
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
    throw new PollUsageError(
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
      FROM public.poll_automation_usage
      WHERE "usageDate" = $1
      FOR UPDATE
    `, [reservation.usageDate]);

    if (
      !usage.rows[0] ||
      usage.rows[0].requestCount <
        reservation.requestNumber
    ) {
      throw new PollUsageError(
        "INVALID_USAGE_RESERVATION"
      );
    }

    const inserted = await client.query(`
      INSERT INTO
        public.poll_automation_request_successes (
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
      UPDATE public.poll_automation_usage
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
      throw new PollUsageError(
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

export async function getTodayPollUsage():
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
      LEFT JOIN public.poll_automation_usage u
        ON u."usageDate" = today."usageDate"
    `, [TIMEZONE]);

  return result.rows[0];
}

export async function withPollUsage<
  T extends {
    totalTokens: number | null;
  }
>(
  kind: PollRequestKind,
  operation: () => Promise<T>,
  priority: PollRequestPriority = "ESSENTIAL"
): Promise<T> {
  const reservation =
    await reservePollUsage(kind, priority);

  // Failed or interrupted requests are never
  // refunded because the provider may have
  // already processed and billed the request.
  const result = await operation();

  try {
    await recordPollUsageSuccess(
      reservation,
      result.totalTokens
    );
  } catch {
    // The request reservation remains charged
    // against the persistent daily budget.
    // Do not regenerate successful content solely
    // because success telemetry could not be saved.
    console.error(
      "[AI Polls] Usage success accounting failed",
      {
        usageDate: reservation.usageDate,
        kind: reservation.kind,
        requestNumber: reservation.requestNumber,
      }
    );
  }

  return result;
}
