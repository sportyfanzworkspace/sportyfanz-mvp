import "server-only";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import {
  type PollGenerationJob,
} from "./job-service";

// Cooperative yielding is not a failed attempt.
// Preserve all completed checkpoints.
// Use only after successful bounded work or while
// waiting for an eligible publication window.
// Provider failures must use failPollJob instead.

export async function yieldPollJob(
  job: PollGenerationJob
): Promise<boolean> {
  const result =
    await getDiscoveryPool().query(`
      UPDATE public.poll_generation_jobs
      SET
        "status" = CASE
          WHEN "expiresAt" <= clock_timestamp()
            THEN 'CANCELLED'
          ELSE 'RETRY'
        END,
        "attempts" = GREATEST(
          "attempts" - 1, 0
        ),
        "nextRetryAt" = CASE
          WHEN "expiresAt" > clock_timestamp()
            THEN clock_timestamp()
          ELSE NULL
        END,
        "completedAt" = CASE
          WHEN "expiresAt" <= clock_timestamp()
            THEN clock_timestamp()
          ELSE NULL
        END,
        "lastErrorCode" = CASE
          WHEN "expiresAt" <= clock_timestamp()
            THEN 'JOB_EXPIRED'
          ELSE NULL
        END,
        "lockToken" = NULL,
        "lockExpiresAt" = NULL,
        "heartbeatAt" = NULL,
        "updatedAt" = NOW()
      WHERE "id" = $1
        AND "lockToken" = $2
        AND "status" = 'RUNNING'
        AND "lockExpiresAt" > clock_timestamp()
    `, [
      job.id,
      job.lockToken,
    ]);

  return result.rowCount === 1;
}

// Rejected factual content must not be retried
// unchanged. Historical verification records remain
// available for auditing. Publication must match the
// current content fingerprint.
// Never reset a job containing images
// that have already been uploaded.

export async function resetRejectedPollContent(
  job: PollGenerationJob
): Promise<boolean> {
  const result =
    await getDiscoveryPool().query(`
      UPDATE public.poll_generation_jobs
      SET
        "generatedContent" = NULL,
        "verificationData" = NULL,
        "imageManifest" = NULL,
        "textModel" = NULL,
        "imageModel" = NULL,
        "stage" = 'PENDING',
        "updatedAt" = NOW()
      WHERE "id" = $1
        AND "lockToken" = $2
        AND "status" = 'RUNNING'
        AND "lockExpiresAt" > clock_timestamp()
        AND "expiresAt" > clock_timestamp()
        AND "imageManifest" IS NULL
    `, [
      job.id,
      job.lockToken,
    ]);

  return result.rowCount === 1;
}
