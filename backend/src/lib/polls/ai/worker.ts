import "server-only";

import {
  wasPollContentRejected,
} from "./rejected-content-service";


import {
  assertFreshPollMatch,
} from "./match-publication-guard";

import {
  PollUsageError,
} from "./usage-controller";


import {
  isPollAutomationEnabled,
} from "./config";

import {
  acquireNextPollJob,
  recoverExpiredPollJobs,
  cancelMissedPollJobs,
  savePollJobCheckpoint,
  renewPollJobLease,
  failPollJob,
  PollJobError,
  type PollGenerationJob,
} from "./job-service";

import {
  yieldPollJob,
  resetRejectedPollContent,
} from "./worker-recovery";

import {
  buildPollGenerationRequest,
} from "./generation-request-service";

import {
  generateAIPoll,
} from "./poll-generator";

import {
  generateTemplatePoll,
} from "./template-generator";

import {
  validateGeneratedPoll,
} from "./poll-validator";

import {
  getPollEditorialRejections,
} from "./editorial-policy";

import {
  verifyGeneratedPoll,
} from "./content-verifier";

import {
  persistPollVerification,
} from "./verification-persistence";

import {
  preparePollImage,
} from "./image-storage-service";

import {
  publishGeneratedPoll,
} from "./publication-service";

import {
  createPollVerificationFingerprint,
} from "./content-fingerprint";

import {
  GeminiPollError,
} from "./gemini-client";

import type {
  GeneratedPollContent,
  PollContentVerificationResult,
  PollImageManifest,
  PollAutomationSettingsSnapshot,
} from "./types";

function readContent(
  job: PollGenerationJob
): GeneratedPollContent {
  if (!job.generatedContent) {
    throw new PollJobError(
      "GENERATED_CONTENT_REQUIRED"
    );
  }

  return JSON.parse(job.generatedContent);
}

function readVerification(
  job: PollGenerationJob,
  content: GeneratedPollContent
): PollContentVerificationResult {
  if (!job.verificationData) {
    throw new PollJobError(
      "CONTENT_VERIFICATION_REQUIRED"
    );
  }

  const verification =
    JSON.parse(job.verificationData) as PollContentVerificationResult;

  if (
    verification.contentFingerprint !==
      createPollVerificationFingerprint(content)
  ) {
    throw new PollJobError(
      "VERIFICATION_FINGERPRINT_MISMATCH"
    );
  }

  return verification;
}

async function yieldJob(
  job: PollGenerationJob
): Promise<void> {
  if (!(await yieldPollJob(job))) {
    throw new PollJobError(
      "JOB_YIELD_REJECTED"
    );
  }
}

async function rejectContent(
  job: PollGenerationJob,
  code: string
): Promise<void> {
  if (!(await resetRejectedPollContent(job))) {
    throw new PollJobError(
      "CONTENT_RESET_REJECTED"
    );
  }

  if (!(await failPollJob(job, code, true))) {
    throw new PollJobError(
      "JOB_FAILURE_CHECKPOINT_REJECTED"
    );
  }
}

async function rejectInvalidEditorialContent(
  job: PollGenerationJob,
  content: GeneratedPollContent
): Promise<boolean> {
  const reasons =
    getPollEditorialRejections(content);

  if (reasons.length === 0) {
    return false;
  }

  const code =
    `POLL_VALIDATION_${reasons[0]}`;

  await rejectContent(job, code);

  return true;
}

function safeErrorCode(
  error: unknown
): string {
  // Preserve safe editorial validation reasons
  // without exposing raw provider errors.
  if (
    error instanceof Error &&
    error.message.startsWith("POLL_VALIDATION:")
  ) {
    const reason = error.message
      .slice("POLL_VALIDATION:".length)
      .split(",")[0];

    if (/^[A-Z0-9_]{1,80}$/.test(reason)) {
      return `POLL_VALIDATION_${reason}`;
    }

    return "POLL_VALIDATION_FAILED";
  }

  if (
    error &&
    typeof error === "object" &&
    "code" in error &&
    typeof error.code === "string" &&
    /^[A-Z0-9_]{1,100}$/.test(error.code)
  ) {
    return error.code;
  }

  if (
    error instanceof Error &&
    /^[A-Z0-9_]{1,100}$/.test(error.message)
  ) {
    return error.message;
  }

  return "POLL_WORKER_ERROR";
}

export async function executeNextPollJob() {
  if (!isPollAutomationEnabled()) {
    return {
      enabled: false,
      processed: false,
    };
  }

  await recoverExpiredPollJobs();
  await cancelMissedPollJobs();

  const job = await acquireNextPollJob();

  if (!job) {
    return {
      enabled: true,
      processed: false,
    };
  }

  try {
    await renewPollJobLease(job);

    const snapshot =
      JSON.parse(job.settingsSnapshot) as PollAutomationSettingsSnapshot;

    if (
      job.stage === "PENDING" ||
      job.stage === "GENERATING"
    ) {
      const request =
        await buildPollGenerationRequest(job);

      await savePollJobCheckpoint(job, {
        stage: "GENERATING",
      });

      let content: GeneratedPollContent;
      let model: string;

      try {
        const generated =
          await generateAIPoll(request);

        content = generated.content;
        model = generated.model;

      } catch (error) {
        // Do not hide configuration, authentication
        // or unexpected database failures.
        const fallbackAllowed =
          error instanceof GeminiPollError &&
          [
            "RATE_LIMIT",
            "NETWORK_ERROR",
            "PROVIDER_ERROR",
            "EMPTY_RESPONSE",
            "INVALID_JSON",
            "GENERATION_BLOCKED",
          ].includes(error.code);

        if (!fallbackAllowed) {
          throw error;
        }

        const fallback =
          generateTemplatePoll(request);

        if (!fallback) {
          throw error;
        }

        content = fallback;
        model = "sportyfanz-poll-template-v1";
      }

      if (
        await wasPollContentRejected(
          job.id,
          content
        )
      ) {
        await rejectContent(
          job,
          "PREVIOUSLY_REJECTED_POLL_CONTENT"
        );

        return {
          enabled: true,
          processed: true,
          jobId: job.id,
          outcome: "CONTENT_REJECTED",
        };
      }

      await savePollJobCheckpoint(job, {
        stage: "VALIDATING",
        generatedContent: JSON.stringify(content),
        textModel: model,
      });

      await yieldJob(job);

      return {
        enabled: true,
        processed: true,
        jobId: job.id,
        outcome: "CONTENT_GENERATED",
      };
    }

    if (job.stage === "VALIDATING") {
      const content = readContent(job);

      const request =
        await buildPollGenerationRequest(job);

      validateGeneratedPoll(content, request);

      if (
        await rejectInvalidEditorialContent(
          job,
          content
        )
      ) {
        return {
          enabled: true,
          processed: true,
          jobId: job.id,
          outcome: "CONTENT_REJECTED",
        };
      }

      await savePollJobCheckpoint(job, {
        stage: "VERIFYING",
      });

      await yieldJob(job);

      return {
        enabled: true,
        processed: true,
        jobId: job.id,
        outcome: "CONTENT_VALIDATED",
      };
    }

    if (job.stage === "VERIFYING") {
      const content = readContent(job);

      if (job.verificationData !== null) {
        const existing =
          readVerification(job, content);

        if (!existing.verified) {
          await rejectContent(
            job,
            existing.rejectionCode ??
              "POLL_CONTENT_VERIFICATION_FAILED"
          );

          return {
            enabled: true,
            processed: true,
            jobId: job.id,
            outcome: "CONTENT_REJECTED",
          };
        }

        throw new PollJobError(
          "UNEXPECTED_VERIFICATION_STAGE"
        );
      }

      const request =
        await buildPollGenerationRequest(job);

      if (
        await wasPollContentRejected(
          job.id,
          content
        )
      ) {
        await rejectContent(
          job,
          "PREVIOUSLY_REJECTED_POLL_CONTENT"
        );

        return {
          enabled: true,
          processed: true,
          jobId: job.id,
          outcome: "CONTENT_REJECTED",
        };
      }

      if (
        await rejectInvalidEditorialContent(
          job,
          content
        )
      ) {
        return {
          enabled: true,
          processed: true,
          jobId: job.id,
          outcome: "CONTENT_REJECTED",
        };
      }

      const verification =
        await verifyGeneratedPoll(
          content,
          request
        );

      await persistPollVerification(
        job,
        content,
        request,
        verification
      );

      if (!verification.verified) {
        await rejectContent(
          job,
          verification.rejectionCode ??
            "POLL_CONTENT_VERIFICATION_FAILED"
        );

        return {
          enabled: true,
          processed: true,
          jobId: job.id,
          outcome: "CONTENT_REJECTED",
        };
      }

      await yieldJob(job);

      return {
        enabled: true,
        processed: true,
        jobId: job.id,
        outcome: "CONTENT_VERIFIED",
      };
    }

    if (job.stage === "GENERATING_IMAGE") {
      const content = readContent(job);

      const verification =
        readVerification(job, content);

      if (!verification.verified) {
        throw new PollJobError(
          "UNVERIFIED_IMAGE_CONTENT"
        );
      }

      if (job.imageManifest !== null) {
        throw new PollJobError(
          "UNEXPECTED_IMAGE_CHECKPOINT"
        );
      }

      if (
        await rejectInvalidEditorialContent(
          job,
          content
        )
      ) {
        return {
          enabled: true,
          processed: true,
          jobId: job.id,
          outcome: "CONTENT_REJECTED",
        };
      }

      await assertFreshPollMatch(
        content,
        verification
      );

      if (snapshot.generateImages === true) {
        const image =
          await preparePollImage(
            job,
            content,
            verification
          );

        await savePollJobCheckpoint(job, {
          stage: "READY",
          imageManifest:
            JSON.stringify(image.manifest),
          imageModel: image.model,
        });

      } else if (
        snapshot.generateImages === false
      ) {
        await savePollJobCheckpoint(job, {
          stage: "READY",
          imageManifest: "null",
        });

      } else {
        throw new PollJobError(
          "INVALID_IMAGE_SETTINGS"
        );
      }

      await yieldJob(job);

      return {
        enabled: true,
        processed: true,
        jobId: job.id,
        outcome: "PUBLICATION_READY",
      };
    }

    if (job.stage === "READY") {
      const content = readContent(job);

      const verification =
        readVerification(job, content);

      if (
        !verification.verified ||
        job.imageManifest === null
      ) {
        throw new PollJobError(
          "PUBLICATION_CHECKPOINT_INCOMPLETE"
        );
      }

      if (
        new Date(job.startsAt).getTime() >
          Date.now()
      ) {
        await yieldJob(job);

        return {
          enabled: true,
          processed: true,
          jobId: job.id,
          outcome: "WAITING_FOR_PUBLICATION",
        };
      }

      await assertFreshPollMatch(
        content,
        verification
      );

      await renewPollJobLease(job);

      const image =
        JSON.parse(job.imageManifest) as PollImageManifest | null;

      const publication =
        await publishGeneratedPoll(
          job,
          content,
          verification,
          image
        );

      return {
        enabled: true,
        processed: true,
        jobId: job.id,
        outcome: "PUBLISHED",
        publication,
      };
    }

    throw new PollJobError(
      "UNSUPPORTED_WORKER_STAGE"
    );

  } catch (error) {
    const code = safeErrorCode(error);

    const terminalCodes = [
      "MISSING_API_KEY",
      "INVALID_MODEL",
      "ACCESS_RESTRICTED",
      "AUTOMATION_DISABLED",
      "MATCH_PUBLICATION_FIXTURE_INVALID",
      "MATCH_PUBLICATION_EVIDENCE_INVALID",
      "MATCH_PUBLICATION_CONTEXT_CHANGED",
      "PRE_MATCH_WINDOW_CLOSED",
      "LIVE_MATCH_WINDOW_CLOSED",
      "POST_MATCH_STATUS_INVALID",
      "PUBLICATION_EDITORIAL_POLICY_FAILED",
      "PUBLICATION_SCHEDULE_SLOT_MISMATCH",
      "VERIFICATION_SCHEDULE_SLOT_MISMATCH",
      "DUPLICATE_PUBLICATION_NEWS_SOURCE",
      "POLL_VALIDATION_SCHEDULED_NEWS_EVIDENCE_EXPIRED",
      "SCHEDULED_NEWS_EVIDENCE_REQUIRED",
      "DUPLICATE_PUBLICATION_CONTENT",
      "DUPLICATE_PUBLICATION_FINGERPRINT",
      "DUPLICATE_POLL_QUESTION",
      "POLL_IMAGE_STORAGE_NOT_CONFIGURED",
      "POLL_IMAGE_STORAGE_CONFLICT",
      "STORED_POLL_IMAGE_HASH_MISMATCH",
      "INVALID_GENERATION_SETTINGS",
      "NO_ENABLED_POLL_SPORT",
      "POLL_EVENT_UNAVAILABLE",
      "UNSUPPORTED_WORKER_STAGE",
      "VERIFICATION_RECORD_CONFLICT",
      "VERIFICATION_FINGERPRINT_MISMATCH",
    ];

    const updated =
      await failPollJob(
        job,
        code,
        !terminalCodes.includes(code) &&
          !(error instanceof PollUsageError)
      );

    return {
      enabled: true,
      processed: true,
      jobId: job.id,
      outcome: updated
        ? "PROCESSING_FAILED"
        : "JOB_LEASE_LOST",
      errorCode: code,
    };
  }
}
