import "server-only";

import {
  getTriviaRetryPolicy,
} from "./retry-policy";

import { randomUUID } from "node:crypto";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import {
  isAITriviaEnabled,
} from "./config";

import {
  TRIVIA_SETTINGS_KEY,
} from "./settings-service";

import type {
  AITriviaFormat,
} from "./types";

const LEASE_SECONDS = 300;

export type TriviaJobStage =
  | "PENDING"
  | "GENERATING"
  | "VALIDATING"
  | "VERIFYING"
  | "GENERATING_IMAGES"
  | "READY"
  | "PUBLISHING"
  | "PUBLISHED";

export type TriviaGenerationJob = {
  id: number;
  jobKey: string;
  format: AITriviaFormat;
  questionCount: number;
  scheduleDate: string;
  scheduleSlot: number;
  settingsRevision: number;
  settingsSnapshot: string;
  status: string;
  stage: TriviaJobStage;
  attempts: number;
  maxAttempts: number;
  generatedContent: string | null;
  verificationData: string | null;
  imageManifest: string | null;
  textModel: string | null;
  imageModel: string | null;
  scheduledAt: Date;
  startsAt: Date;
  endsAt: Date;
  lockToken: string;
  lockExpiresAt: Date;
};

export class TriviaJobError extends Error {
  constructor(
    public readonly code: string
  ) {
    super(code);
    this.name = "TriviaJobError";
  }
}

export async function recoverExpiredTriviaJobs() {
  const result =
    await getDiscoveryPool().query(`
      UPDATE public.trivia_generation_jobs
      SET
        "status" = CASE
          WHEN "startsAt" <= clock_timestamp()
            THEN 'CANCELLED'
          WHEN "attempts" >= "maxAttempts"
            THEN 'FAILED'
          WHEN "startsAt" <=
            clock_timestamp() + INTERVAL '60 seconds'
            THEN 'FAILED'
          ELSE 'RETRY'
        END,
        "lastErrorCode" = 'LEASE_EXPIRED',
        "nextRetryAt" = CASE
          WHEN "attempts" < "maxAttempts"
            AND "startsAt" >
              clock_timestamp() + INTERVAL '60 seconds'
          THEN clock_timestamp() +
            INTERVAL '60 seconds'
          ELSE NULL
        END,
        "completedAt" = CASE
          WHEN "attempts" >= "maxAttempts"
            OR "startsAt" <=
              clock_timestamp() + INTERVAL '60 seconds'
          THEN clock_timestamp()
          ELSE NULL
        END,
        "lockToken" = NULL,
        "lockExpiresAt" = NULL,
        "heartbeatAt" = NULL,
        "updatedAt" = NOW()
      WHERE
        "status" = 'RUNNING'
        AND (
          "lockExpiresAt" IS NULL
          OR "lockExpiresAt" <= clock_timestamp()
        )
    `);

  return result.rowCount ?? 0;
}

export async function cancelMissedTriviaJobs() {
  const result =
    await getDiscoveryPool().query(`
      UPDATE public.trivia_generation_jobs
      SET
        "status" = 'CANCELLED',
        "lastErrorCode" = 'SCHEDULE_MISSED',
        "completedAt" = clock_timestamp(),
        "nextRetryAt" = NULL,
        "lockToken" = NULL,
        "lockExpiresAt" = NULL,
        "heartbeatAt" = NULL,
        "updatedAt" = NOW()
      WHERE
        "status" IN ('PENDING', 'RETRY')
        AND "startsAt" <= clock_timestamp()
    `);

  return result.rowCount ?? 0;
}

export async function acquireNextTriviaJob():
  Promise<TriviaGenerationJob | null> {
  if (!isAITriviaEnabled()) {
    return null;
  }

  const client =
    await getDiscoveryPool().connect();

  try {
    await client.query("BEGIN");

    const settings =
      await client.query<{
        enabled: boolean;
      }>(`
        SELECT "enabled"
        FROM public.trivia_automation_settings
        WHERE "settingsKey" = $1
        FOR UPDATE
      `, [TRIVIA_SETTINGS_KEY]);

    if (!settings.rows[0]?.enabled) {
      await client.query("COMMIT");
      return null;
    }

    const token = randomUUID();

    const result =
      await client.query<TriviaGenerationJob>(`
        WITH candidate AS (
          SELECT "id"
          FROM public.trivia_generation_jobs
          WHERE
            "status" IN ('PENDING', 'RETRY')
            AND "scheduledAt" <= clock_timestamp()
            AND "startsAt" > clock_timestamp()
            AND "attempts" < "maxAttempts"
            AND (
              "nextRetryAt" IS NULL
              OR "nextRetryAt" <= clock_timestamp()
            )
          ORDER BY "scheduledAt", "id"
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        )
        UPDATE public.trivia_generation_jobs j
        SET
          "status" = 'RUNNING',
          "attempts" = j."attempts" + 1,
          "lockToken" = $1,
          "lockExpiresAt" =
            clock_timestamp() +
            $2::integer * INTERVAL '1 second',
          "heartbeatAt" = clock_timestamp(),
          "startedAt" = COALESCE(
            j."startedAt",
            clock_timestamp()
          ),
          "nextRetryAt" = NULL,
          "lastErrorCode" = NULL,
          "updatedAt" = NOW()
        FROM candidate
        WHERE j."id" = candidate."id"
        RETURNING j.*
      `, [token, LEASE_SECONDS]);

    await client.query("COMMIT");

    return result.rows[0] ?? null;

  } catch (error) {
    await client.query("ROLLBACK")
      .catch(() => {});

    throw error;

  } finally {
    client.release();
  }
}

export async function renewTriviaJobLease(
  job: TriviaGenerationJob
): Promise<void> {
  if (!isAITriviaEnabled()) {
    throw new TriviaJobError(
      "AUTOMATION_DISABLED"
    );
  }

  const result =
    await getDiscoveryPool().query(`
      UPDATE public.trivia_generation_jobs j
      SET
        "lockExpiresAt" =
          clock_timestamp() +
          $3::integer * INTERVAL '1 second',
        "heartbeatAt" = clock_timestamp(),
        "updatedAt" = NOW()
      WHERE
        j."id" = $1
        AND j."lockToken" = $2
        AND j."status" = 'RUNNING'
        AND j."lockExpiresAt" > clock_timestamp()
        AND j."startsAt" > clock_timestamp()
        AND EXISTS (
          SELECT 1
          FROM public.trivia_automation_settings
          WHERE "settingsKey" = $4
            AND "enabled" = true
        )
    `, [
      job.id,
      job.lockToken,
      LEASE_SECONDS,
      TRIVIA_SETTINGS_KEY,
    ]);

  if (result.rowCount !== 1) {
    throw new TriviaJobError(
      "JOB_LEASE_LOST_OR_DISABLED"
    );
  }
}

type JobCheckpoint = {
  stage: TriviaJobStage;
  generatedContent?: string;
  verificationData?: string;
  imageManifest?: string;
  textModel?: string;
  imageModel?: string;
};

export async function saveTriviaJobCheckpoint(
  job: TriviaGenerationJob,
  checkpoint: JobCheckpoint
): Promise<void> {
  const allowedStages: TriviaJobStage[] = [
    "PENDING",
    "GENERATING",
    "VALIDATING",
    "VERIFYING",
    "GENERATING_IMAGES",
    "READY",
    "PUBLISHING",
  ];

  if (!allowedStages.includes(checkpoint.stage)) {
    throw new TriviaJobError(
      "INVALID_JOB_STAGE"
    );
  }

  await renewTriviaJobLease(job);

  const result =
    await getDiscoveryPool().query(`
      UPDATE public.trivia_generation_jobs
      SET
        "stage" = $3,
        "generatedContent" =
          COALESCE($4, "generatedContent"),
        "verificationData" =
          COALESCE($5, "verificationData"),
        "imageManifest" =
          COALESCE($6, "imageManifest"),
        "textModel" =
          COALESCE($7, "textModel"),
        "imageModel" =
          COALESCE($8, "imageModel"),
        "heartbeatAt" = clock_timestamp(),
        "updatedAt" = NOW()
      WHERE
        "id" = $1
        AND "lockToken" = $2
        AND "status" = 'RUNNING'
        AND "lockExpiresAt" > clock_timestamp()
        AND "startsAt" > clock_timestamp()
    `, [
      job.id,
      job.lockToken,
      checkpoint.stage,
      checkpoint.generatedContent ?? null,
      checkpoint.verificationData ?? null,
      checkpoint.imageManifest ?? null,
      checkpoint.textModel ?? null,
      checkpoint.imageModel ?? null,
    ]);

  if (result.rowCount !== 1) {
    throw new TriviaJobError(
      "JOB_CHECKPOINT_REJECTED"
    );
  }
}

export async function failTriviaJob(
  job: TriviaGenerationJob,
  errorCode: string,
  retryable: boolean
): Promise<boolean> {
  const safeCode =
    /^[A-Z0-9_]{1,100}$/.test(errorCode)
      ? errorCode
      : "TRIVIA_JOB_ERROR";

  const policy = getTriviaRetryPolicy(
    safeCode,
    job.attempts,
    retryable
  );

  const retrySeconds = policy.delaySeconds;

  const result =
    await getDiscoveryPool().query(`
      WITH decision AS (
        SELECT
          "id",
          CASE
            WHEN "startsAt" <= clock_timestamp()
              THEN 'CANCELLED'
            WHEN $4::boolean
              AND "attempts" < $6::integer
              AND "startsAt" >
                clock_timestamp() +
                $5::integer * INTERVAL '1 second'
              THEN 'RETRY'
            ELSE 'FAILED'
          END AS "nextStatus"
        FROM public.trivia_generation_jobs
        WHERE
          "id" = $1
          AND "lockToken" = $2
          AND "status" = 'RUNNING'
          AND "lockExpiresAt" > clock_timestamp()
        FOR UPDATE
      )
      UPDATE public.trivia_generation_jobs j
      SET
        "status" = decision."nextStatus",
        "maxAttempts" = CASE
          WHEN decision."nextStatus" = 'RETRY'
          THEN GREATEST(
            j."maxAttempts",
            $6::integer
          )
          ELSE j."maxAttempts"
        END,
        "lastErrorCode" = $3,
        "nextRetryAt" = CASE
          WHEN decision."nextStatus" = 'RETRY'
          THEN clock_timestamp() +
            $5::integer * INTERVAL '1 second'
          ELSE NULL
        END,
        "completedAt" = CASE
          WHEN decision."nextStatus" = 'RETRY'
          THEN NULL
          ELSE clock_timestamp()
        END,
        "lockToken" = NULL,
        "lockExpiresAt" = NULL,
        "heartbeatAt" = NULL,
        "updatedAt" = NOW()
      FROM decision
      WHERE j."id" = decision."id"
    `, [
      job.id,
      job.lockToken,
      safeCode,
      policy.retryable,
      retrySeconds,
      policy.maximumAttempts,
    ]);

  return result.rowCount === 1;
}


export async function deferTriviaBudgetJob(
  job: TriviaGenerationJob
): Promise<boolean> {
  const result =
    await getDiscoveryPool().query(`
      WITH decision AS (
        SELECT
          "id",
          CASE
            WHEN "startsAt" <= clock_timestamp()
              THEN 'CANCELLED'
            WHEN "startsAt" >
              clock_timestamp() + INTERVAL '60 seconds'
              THEN 'RETRY'
            ELSE 'FAILED'
          END AS "nextStatus"
        FROM public.trivia_generation_jobs
        WHERE "id" = $1
          AND "lockToken" = $2
          AND "status" = 'RUNNING'
          AND "lockExpiresAt" > clock_timestamp()
        FOR UPDATE
      )
      UPDATE public.trivia_generation_jobs j
      SET
        "status" = decision."nextStatus",
        "attempts" = GREATEST(j."attempts" - 1, 0),
        "lastErrorCode" = 'TRIVIA_TEXT_BUDGET_PROTECTED',
        "nextRetryAt" = CASE
          WHEN decision."nextStatus" = 'RETRY'
          THEN clock_timestamp() + INTERVAL '60 seconds'
          ELSE NULL
        END,
        "completedAt" = CASE
          WHEN decision."nextStatus" = 'RETRY'
          THEN NULL
          ELSE clock_timestamp()
        END,
        "lockToken" = NULL,
        "lockExpiresAt" = NULL,
        "heartbeatAt" = NULL,
        "updatedAt" = NOW()
      FROM decision
      WHERE j."id" = decision."id"
    `, [
      job.id,
      job.lockToken,
    ]);

  return result.rowCount === 1;
}
