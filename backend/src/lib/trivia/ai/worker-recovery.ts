import "server-only";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import {
  type TriviaGenerationJob,
} from "./job-service";

// Cooperative yielding is not a failed attempt.
// Preserve all completed checkpoints.

export async function yieldTriviaJob(
  job: TriviaGenerationJob
): Promise<boolean> {
  const result =
    await getDiscoveryPool().query(`
      UPDATE public.trivia_generation_jobs
      SET
        "status" = CASE
          WHEN "startsAt" <= clock_timestamp()
            THEN 'CANCELLED'
          ELSE 'RETRY'
        END,
        "attempts" = GREATEST(
          "attempts" - 1, 0
        ),
        "nextRetryAt" = CASE
          WHEN "startsAt" > clock_timestamp()
            THEN clock_timestamp()
          ELSE NULL
        END,
        "completedAt" = CASE
          WHEN "startsAt" <= clock_timestamp()
            THEN clock_timestamp()
          ELSE NULL
        END,
        "lastErrorCode" = CASE
          WHEN "startsAt" <= clock_timestamp()
            THEN 'SCHEDULE_MISSED'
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
// unchanged. Never reset a job containing images
// that have already been uploaded.

export async function resetRejectedTriviaContent(
  job: TriviaGenerationJob
): Promise<boolean> {
  const result =
    await getDiscoveryPool().query(`
      UPDATE public.trivia_generation_jobs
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
        AND "startsAt" > clock_timestamp()
        AND "imageManifest" IS NULL
    `, [
      job.id,
      job.lockToken,
    ]);

  return result.rowCount === 1;
}
