import "server-only";

import {
  withTriviaJobBudget,
} from "./request-budget-context";

import { isAITriviaEnabled } from "./config";

import {
  recoverExpiredTriviaJobs,
  cancelMissedTriviaJobs,
  acquireNextTriviaJob,
  failTriviaJob,
  deferTriviaBudgetJob,
} from "./job-service";

import {
  prepareTriviaGenerationJob,
  TriviaPipelineYield,
} from "./generation-pipeline";

import {
  yieldTriviaJob,
  resetRejectedTriviaContent,
} from "./worker-recovery";

import { scheduleTriviaJobs } from "./scheduler";
import { publishGeneratedTrivia } from "./publication-service";
import { closeExpiredGeneratedTrivia } from "./closure-service";

import {
  TriviaContentError,
} from "./question-validator";

const RETRYABLE_ERRORS = new Set([
  "NETWORK_ERROR",
  "RATE_LIMIT",
  "PROVIDER_ERROR",
  "INVALID_RESPONSE",
  "EMPTY_RESPONSE",
  "INVALID_JSON",
  "IMAGE_NETWORK_ERROR",
  "IMAGE_RATE_LIMIT",
  "IMAGE_PROVIDER_ERROR",
  "TRIVIA_IMAGE_VERIFICATION_FAILED",
  "NO_TRUSTED_GENERATION_EVIDENCE",
  "UNRETRIEVED_GENERATION_SOURCE",
]);

function getSafeErrorCode(error: unknown): string {
  if (!(error instanceof Error)) {
    return "TRIVIA_WORKER_ERROR";
  }

  if (error instanceof TriviaContentError) {
    return "TRIVIA_CONTENT_INVALID";
  }

  if (error.message.startsWith("TRIVIA_DUPLICATE:")) {
    return "TRIVIA_DUPLICATE";
  }

  const candidate =
    "code" in error &&
    typeof error.code === "string"
      ? error.code
      : error.message;

  return /^[A-Z0-9_]{1,100}$/.test(candidate)
    ? candidate
    : "TRIVIA_WORKER_ERROR";
}

export async function runTriviaWorker() {
  if (!isAITriviaEnabled()) {
    return {
      enabled: false,
      outcome: "DISABLED",
    };
  }

  const closure =
    await closeExpiredGeneratedTrivia();

  await recoverExpiredTriviaJobs();
  await cancelMissedTriviaJobs();

  const scheduling =
    await scheduleTriviaJobs();

  if (!scheduling.enabled) {
    return {
      enabled: false,
      outcome: "ADMIN_DISABLED",
      closure,
    };
  }

  const job = await acquireNextTriviaJob();

  if (!job) {
    return {
      enabled: true,
      outcome: "IDLE",
      scheduling,
      closure,
    };
  }

  try {
    const prepared =
      await withTriviaJobBudget(
        job,
        () => prepareTriviaGenerationJob(job, {
          maxOperations: 1,
        })
      );

    const publication =
      await publishGeneratedTrivia(
        job,
        prepared
      );

    return {
      enabled: true,
      outcome: "PUBLISHED",
      jobId: job.id,
      publication,
      scheduling,
      closure,
    };

  } catch (error) {
    if (error instanceof TriviaPipelineYield) {
      const released =
        await yieldTriviaJob(job);

      return {
        enabled: true,
        outcome: released
          ? "CHECKPOINT_SAVED"
          : "LEASE_LOST",
        jobId: job.id,
        scheduling,
        closure,
      };
    }

    const code = getSafeErrorCode(error);

    if (
      code === "AUTOMATION_DISABLED" ||
      code === "JOB_LEASE_LOST_OR_DISABLED"
    ) {
      const released =
        await yieldTriviaJob(job);

      return {
        enabled: isAITriviaEnabled(),
        outcome: released
          ? "PAUSED"
          : "LEASE_LOST",
        jobId: job.id,
      };
    }

    if (code === "TRIVIA_TEXT_BUDGET_PROTECTED") {
      const recorded =
        await deferTriviaBudgetJob(job);

      return {
        enabled: true,
        outcome: recorded
          ? "BUDGET_PROTECTION_RECORDED"
          : "LEASE_LOST",
        jobId: job.id,
        errorCode: code,
      };
    }

    let retryable =
      RETRYABLE_ERRORS.has(code);

    // Permanent provider access and configuration
    // failures must not consume repeated attempts.
    if (
      error instanceof Error &&
      "httpStatus" in error &&
      typeof error.httpStatus === "number" &&
      error.httpStatus >= 400 &&
      error.httpStatus < 500 &&
      error.httpStatus !== 408 &&
      error.httpStatus !== 429
    ) {
      retryable = false;
    }

    if (
      code === "TRIVIA_FACT_VERIFICATION_FAILED" ||
      code === "TRIVIA_DUPLICATE" ||
      code === "TRIVIA_CONTENT_INVALID"
    ) {
      retryable =
        await resetRejectedTriviaContent(job);
    }

    // Daily budget exhaustion and configuration
    // failures must not trigger repeated requests.

    const recorded =
      await failTriviaJob(
        job,
        code,
        retryable
      );

    console.warn("[AI Trivia] Job interrupted", {
      jobId: job.id,
      code,
      httpStatus:
        error instanceof Error &&
        "httpStatus" in error &&
        typeof error.httpStatus === "number"
          ? error.httpStatus
          : undefined,
      retryable,
      recorded,
    });

    return {
      enabled: true,
      outcome: recorded
        ? "JOB_ERROR_RECORDED"
        : "LEASE_LOST",
      jobId: job.id,
      errorCode: code,
      retryable,
    };
  }
}
