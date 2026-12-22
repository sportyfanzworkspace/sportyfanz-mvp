import "server-only";

import sharp from "sharp";

import { createHash } from "node:crypto";

import {
  createPollImageIdentity,
  uploadRecoverablePollImage,
} from "./recoverable-image-upload";

import {
  POLL_IMAGE_CONFIG,
  isPollAutomationEnabled,
} from "./config";

import {
  selectPollImage,
} from "./hybrid-image-service";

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
  PollImageManifest,
} from "./types";

const IMAGE_URL_PATTERN =
  /^https:\/\/www\.sportyfanz\.com\/uploads\/sportyfanz\/polls\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/i;

async function verifyStoredImage(
  imageUrl: string,
  expectedHash: string
): Promise<number> {
  if (!IMAGE_URL_PATTERN.test(imageUrl)) {
    throw new Error(
      "INVALID_STORED_POLL_IMAGE_URL"
    );
  }

  const response = await fetch(imageUrl, {
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });

  if (
    !response.ok ||
    response.headers
      .get("content-type")
      ?.split(";")[0]
      .trim()
      .toLowerCase() !== "image/webp"
  ) {
    await response.body?.cancel()
      .catch(() => {});

    throw new Error(
      "POLL_IMAGE_STORAGE_VERIFICATION_FAILED"
    );
  }

  const reader =
    response.body?.getReader();

  if (!reader) {
    throw new Error(
      "EMPTY_STORED_POLL_IMAGE"
    );
  }

  const chunks: Buffer[] = [];
  let size = 0;

  try {
    while (true) {
      const { done, value } =
        await reader.read();

      if (done) break;

      size += value.byteLength;

      if (size > POLL_IMAGE_CONFIG.maxBytes) {
        await reader.cancel();

        throw new Error(
          "STORED_POLL_IMAGE_TOO_LARGE"
        );
      }

      chunks.push(Buffer.from(value));
    }
  } finally {
    reader.releaseLock();
  }

  if (size === 0) {
    throw new Error(
      "EMPTY_STORED_POLL_IMAGE"
    );
  }

  const bytes = Buffer.concat(chunks);

  const actualHash =
    createHash("sha256")
      .update(bytes)
      .digest("hex");

  if (actualHash !== expectedHash) {
    throw new Error(
      "STORED_POLL_IMAGE_HASH_MISMATCH"
    );
  }

  const metadata = await sharp(bytes, {
    failOn: "warning",
    limitInputPixels: 16_777_216,
    animated: false,
  }).metadata();

  if (
    metadata.format !== "webp" ||
    metadata.width !== POLL_IMAGE_CONFIG.width ||
    metadata.height !== POLL_IMAGE_CONFIG.height ||
    (metadata.pages ?? 1) > 1
  ) {
    throw new Error(
      "STORED_POLL_IMAGE_METADATA_INVALID"
    );
  }

  // Decode the complete image, not only its header.
  await sharp(bytes, {
    failOn: "warning",
    limitInputPixels: 16_777_216,
  })
    .raw()
    .toBuffer();

  return size;
}

export async function preparePollImage(
  job: PollGenerationJob,
  content: GeneratedPollContent,
  verification: PollContentVerificationResult
): Promise<{
  manifest: PollImageManifest;
  model: string;
}> {
  if (
!isPollAutomationEnabled()
  ) {
    throw new Error(
      "POLL_IMAGES_DISABLED"
    );
  }

  if (
    verification.verified !== true ||
    verification.rejectionCode ||
    verification.contentFingerprint !==
      createPollVerificationFingerprint(content) ||
    job.stage !== "GENERATING_IMAGE" ||
    job.generatedContent !== JSON.stringify(content) ||
    job.verificationData !== JSON.stringify(verification) ||
    job.imageManifest !== null
  ) {
    throw new Error(
      "POLL_IMAGE_CHECKPOINT_INVALID"
    );
  }

  await renewPollJobLease(job);

  const selected =
    await selectPollImage(
      job,
      content,
      verification
    );

  const processed = selected.processed;

  await renewPollJobLease(job);

  const identity =
    createPollImageIdentity(
      job.jobKey,
      verification.contentFingerprint,
      selected.source,
      selected.model,
      processed.bytes
    );

  const expectedHash =
    createHash("sha256")
      .update(processed.bytes)
      .digest("hex");

  const imageUrl =
    await uploadRecoverablePollImage(
      identity,
      processed.bytes
    );

  const storedBytes =
    await verifyStoredImage(
      imageUrl,
      expectedHash
    );

  await renewPollJobLease(job);

  return {
    manifest: {
      imageUrl,
      imageAttribution:
        selected.source === "REAL_IMAGE"
          ? selected.imageAttribution
          : selected.source === "GENERATIVE_IMAGE"
            ? "AI-generated SportyFanz sports illustration"
            : "Original SportyFanz sports illustration",
      ...(selected.source === "REAL_IMAGE"
        ? {
            realImageEvidence:
              selected.realImageEvidence,
          }
        : {}),
      source: selected.source,
      width: POLL_IMAGE_CONFIG.width,
      height: POLL_IMAGE_CONFIG.height,
      bytes: storedBytes,
      verified: true,
    },
    model: selected.model,
  };
}
