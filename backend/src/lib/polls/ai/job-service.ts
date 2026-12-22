import "server-only";

import { randomUUID } from "node:crypto";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import {
  isPollAutomationEnabled,
  POLL_AUTOMATION_LIMITS,
} from "./config";

import {
  POLL_SETTINGS_KEY,
} from "./settings-service";

import type {
  PollAutomationCategory,
  PollAutomationJobStatus,
  PollAutomationStage,
} from "./types";

const LEASE_SECONDS =
  POLL_AUTOMATION_LIMITS.workerLeaseSeconds;

export type PollJobStage = PollAutomationStage;

export type PollGenerationJob = {
  id: number;
  jobKey: string;
  category: PollAutomationCategory;
  scheduleDate: string;
  scheduleSlot: number;
  settingsRevision: number;
  settingsSnapshot: string;
  eventCandidateId: number | null;
  sport: string | null;
  fixtureProvider: string | null;
  fixtureId: string | null;
  competitionId: string | null;
  status: PollAutomationJobStatus;
  stage: PollJobStage;
  priority: number;
  attempts: number;
  maxAttempts: number;
  generatedContent: string | null;
  verificationData: string | null;
  imageManifest: string | null;
  textModel: string | null;
  imageModel: string | null;
  scheduledAt: Date;
  startsAt: Date;
  expiresAt: Date;
  lockToken: string;
  lockExpiresAt: Date;
};

export class PollJobError extends Error {
  constructor(
    public readonly code: string
  ) {
    super(code);
    this.name = "PollJobError";
  }
}

export async function recoverExpiredPollJobs() {
  const result =
    await getDiscoveryPool().query(`
      UPDATE public.poll_generation_jobs
      SET
        "status" = CASE
          WHEN "expiresAt" <= clock_timestamp()
            THEN 'CANCELLED'
          WHEN "attempts" >= "maxAttempts"
            OR "expiresAt" <=
              clock_timestamp() + INTERVAL '60 seconds'
            THEN 'FAILED'
          ELSE 'RETRY'
        END,
        "lastErrorCode" = 'LEASE_EXPIRED',
        "nextRetryAt" = CASE
          WHEN "attempts" < "maxAttempts"
            AND "expiresAt" >
              clock_timestamp() + INTERVAL '60 seconds'
          THEN clock_timestamp() +
            INTERVAL '60 seconds'
          ELSE NULL
        END,
        "completedAt" = CASE
          WHEN "attempts" >= "maxAttempts"
            OR "expiresAt" <=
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

export async function cancelMissedPollJobs() {
  const result =
    await getDiscoveryPool().query(`
      UPDATE public.poll_generation_jobs
      SET
        "status" = 'CANCELLED',
        "lastErrorCode" = 'JOB_EXPIRED',
        "completedAt" = clock_timestamp(),
        "nextRetryAt" = NULL,
        "lockToken" = NULL,
        "lockExpiresAt" = NULL,
        "heartbeatAt" = NULL,
        "updatedAt" = NOW()
      WHERE
        "status" IN ('PENDING', 'RETRY')
        AND "expiresAt" <= clock_timestamp()
    `);

  return result.rowCount ?? 0;
}

export async function acquireNextPollJob():
  Promise<PollGenerationJob | null> {
  if (!isPollAutomationEnabled()) {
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
        FROM public.poll_automation_settings
        WHERE "settingsKey" = $1
        FOR UPDATE
      `, [POLL_SETTINGS_KEY]);

    if (!settings.rows[0]?.enabled) {
      await client.query("COMMIT");
      return null;
    }

    const token = randomUUID();

    const result =
      await client.query<PollGenerationJob>(`
        WITH candidate AS (
          SELECT "id"
          FROM public.poll_generation_jobs
          WHERE
            "status" IN ('PENDING', 'RETRY')
            AND "scheduledAt" <= clock_timestamp()
            AND (
              "stage" <> 'READY'
              OR "startsAt" <= clock_timestamp()
            )
            AND "expiresAt" > clock_timestamp()
            AND "attempts" < "maxAttempts"
            AND (
              "nextRetryAt" IS NULL
              OR "nextRetryAt" <= clock_timestamp()
            )
          ORDER BY
            CASE
              WHEN "category" = 'SCHEDULED'
                AND "startsAt" <=
                  clock_timestamp() +
                  INTERVAL '10 minutes'
              THEN 0
              ELSE 1
            END,
            "priority" DESC,
            "scheduledAt" ASC,
            "id" ASC
          LIMIT 1
          FOR UPDATE SKIP LOCKED
        )
        UPDATE public.poll_generation_jobs j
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

export async function renewPollJobLease(
  job: PollGenerationJob
): Promise<void> {
  if (!isPollAutomationEnabled()) {
    throw new PollJobError(
      "AUTOMATION_DISABLED"
    );
  }

  const result =
    await getDiscoveryPool().query(`
      UPDATE public.poll_generation_jobs j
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
        AND j."expiresAt" > clock_timestamp()
        AND EXISTS (
          SELECT 1
          FROM public.poll_automation_settings
          WHERE "settingsKey" = $4
            AND "enabled" = true
        )
    `, [
      job.id,
      job.lockToken,
      LEASE_SECONDS,
      POLL_SETTINGS_KEY,
    ]);

  if (result.rowCount !== 1) {
    throw new PollJobError(
      "JOB_LEASE_LOST_OR_DISABLED"
    );
  }
}

type JobCheckpoint = {
  stage: PollJobStage;
  generatedContent?: string;
  verificationData?: string;
  imageManifest?: string;
  textModel?: string;
  imageModel?: string;
};

export async function savePollJobCheckpoint(
  job: PollGenerationJob,
  checkpoint: JobCheckpoint
): Promise<void> {
  const allowedStages: PollJobStage[] = [
    "PENDING",
    "GENERATING",
    "VALIDATING",
    "VERIFYING",
    "GENERATING_IMAGE",
    "READY",
    "PUBLISHING",
  ];

  if (!allowedStages.includes(checkpoint.stage)) {
    throw new PollJobError(
      "INVALID_JOB_STAGE"
    );
  }

  await renewPollJobLease(job);

  const result =
    await getDiscoveryPool().query(`
      UPDATE public.poll_generation_jobs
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
        AND "expiresAt" > clock_timestamp()
        AND EXISTS (
          SELECT 1
          FROM public.poll_automation_settings
          WHERE "settingsKey" = $9
            AND "enabled" = true
        )
    `, [
      job.id,
      job.lockToken,
      checkpoint.stage,
      checkpoint.generatedContent ?? null,
      checkpoint.verificationData ?? null,
      checkpoint.imageManifest ?? null,
      checkpoint.textModel ?? null,
      checkpoint.imageModel ?? null,
      POLL_SETTINGS_KEY,
    ]);

  if (result.rowCount !== 1) {
    throw new PollJobError(
      "JOB_CHECKPOINT_REJECTED"
    );
  }
}

export async function failPollJob(
  job: PollGenerationJob,
  errorCode: string,
  retryable: boolean
): Promise<boolean> {
  const safeCode =
    /^[A-Z0-9_]{1,100}$/.test(errorCode)
      ? errorCode
      : "POLL_JOB_ERROR";

  const retrySeconds =
    Math.min(
      900,
      60 * Math.pow(2, job.attempts - 1)
    );

  const result =
    await getDiscoveryPool().query(`
      WITH decision AS (
        SELECT
          "id",
          CASE
            WHEN "expiresAt" <= clock_timestamp()
              THEN 'CANCELLED'
            WHEN $4::boolean
              AND "attempts" < "maxAttempts"
              AND "expiresAt" >
                clock_timestamp() +
                $5::integer * INTERVAL '1 second'
              THEN 'RETRY'
            ELSE 'FAILED'
          END AS "nextStatus"
        FROM public.poll_generation_jobs
        WHERE
          "id" = $1
          AND "lockToken" = $2
          AND "status" = 'RUNNING'
          AND "lockExpiresAt" > clock_timestamp()
        FOR UPDATE
      )
      UPDATE public.poll_generation_jobs j
      SET
        "status" = decision."nextStatus",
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
      retryable,
      retrySeconds,
    ]);

  return result.rowCount === 1;
}
