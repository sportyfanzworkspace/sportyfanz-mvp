import "server-only";

import {
  selectRealPollImage,
} from "./real-image-selection-service";

import {
  isPollRealImageEnabled,
} from "./real-image-config";

import {
  verifyGenerativePollImage,
} from "./image-verifier";


import {
  isPollAutomationEnabled,
  isPollInternalImageEnabled,
  isPollGenerativeImageEnabled,
} from "./config";

import {
  generatePollImage,
  PollImageError,
} from "./image-generator";

import {
  generateInternalPollImage,
} from "./internal-image-generator";

import {
  processPollImage,
  type ProcessedPollImage,
} from "./image-processor";

import {
  renewPollJobLease,
  type PollGenerationJob,
} from "./job-service";

import {
  createPollVerificationFingerprint,
} from "./content-fingerprint";

import type {
  GeneratedPollContent,
  PollContentVerificationResult,
} from "./types";

export type SelectedPollImage = {
  processed: ProcessedPollImage;
  source:
    | "INTERNAL_GRAPHIC"
    | "GENERATIVE_IMAGE"
    | "REAL_IMAGE";
  imageAttribution?: string;
  realImageEvidence?: NonNullable<
    Awaited<ReturnType<typeof selectRealPollImage>>
  > extends infer Result
    ? Omit<Result, "processed" | "imageAttribution">
    : never;
  model: string;
  fallbackReason: string | null;
};

export async function selectPollImage(
  job: PollGenerationJob,
  content: GeneratedPollContent,
  verification: PollContentVerificationResult
): Promise<SelectedPollImage> {
  if (
    !isPollAutomationEnabled() ||
    job.stage !== "GENERATING_IMAGE" ||
    job.generatedContent !==
      JSON.stringify(content) ||
    job.verificationData !==
      JSON.stringify(verification) ||
    job.imageManifest !== null ||
    verification.verified !== true ||
    verification.rejectionCode ||
    verification.contentFingerprint !==
      createPollVerificationFingerprint(content)
  ) {
    throw new PollImageError(
      "INVALID_HYBRID_IMAGE_CHECKPOINT"
    );
  }

  await renewPollJobLease(job);

  let fallbackReason: string | null = null;

  if (isPollRealImageEnabled()) {
    let realImage:
      Awaited<ReturnType<typeof selectRealPollImage>>
      = null;

    try {
      realImage = await selectRealPollImage(
        content,
        verification,
        () => renewPollJobLease(job)
      );
    } catch {
      fallbackReason = "REAL_IMAGE_UNAVAILABLE";

      console.warn(
        "[AI Polls] Real photograph unavailable"
      );
    }

    // Ownership failures must propagate.
    await renewPollJobLease(job);

    if (realImage && isPollRealImageEnabled()) {
      const {
        processed,
        imageAttribution,
        ...realImageEvidence
      } = realImage;

      return {
        processed,
        source: "REAL_IMAGE",
        model: realImage.model,
        imageAttribution,
        realImageEvidence,
        fallbackReason: null,
      };
    }
  }

  if (isPollGenerativeImageEnabled()) {
    let selected: SelectedPollImage | null = null;

    try {
      const raw =
        await generatePollImage(content);

      const processed =
        await processPollImage(raw);

      await renewPollJobLease(job);

      await verifyGenerativePollImage(
        content,
        processed
      );

      selected = {
        processed,
        source: "GENERATIVE_IMAGE",
        model: raw.model,
        fallbackReason: null,
      };

    } catch (error) {
      fallbackReason =
        error instanceof PollImageError
          ? error.code
          : "GENERATIVE_IMAGE_UNAVAILABLE";

      console.warn(
        "[AI Polls] Generative image unavailable",
        { reason: fallbackReason }
      );
    }

    // Lease failures must not be treated as
    // recoverable image provider failures.
    await renewPollJobLease(job);

    if (selected) {
      return selected;
    }
  }

  if (!isPollInternalImageEnabled()) {
    throw new PollImageError(
      "NO_POLL_IMAGE_MODE_AVAILABLE"
    );
  }

  await renewPollJobLease(job);

  const raw =
    await generateInternalPollImage(content);

  const processed =
    await processPollImage(raw);

  await renewPollJobLease(job);

  return {
    processed,
    source: "INTERNAL_GRAPHIC",
    model: raw.model,
    fallbackReason,
  };
}
