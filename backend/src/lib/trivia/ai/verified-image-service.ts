import "server-only";

import {
  createTriviaPreviewFingerprint,
} from "./image-preview-fingerprint";

import {
  withOptionalTriviaBudget,
} from "./request-budget-context";

import {
  createHash,
} from "node:crypto";

import {
  uploadVerifiedTriviaImageToQServers,
} from "@/lib/uploads/qservers-ftps";

import {
  getHybridImageConfig,
} from "./hybrid-image-config";

import {
  createHybridImageCandidate,
  createNeutralImageFallback,
  type HybridImageCandidate,
  type HybridImageProductionRequest,
} from "./hybrid-image-service";

import {
  processTriviaImage,
} from "./image-processor";

import {
  verifyTriviaImage,
  type TriviaImageVerification,
} from "./image-verifier";

import {
  isValidTriviaPhotoProvenance,
} from "./image-publication-policy";

function realImageStorageAllowed(): boolean {
  const currentConfig = getHybridImageConfig();

  return (
    currentConfig.mode === "HYBRID" &&
    currentConfig.realImagesEnabled &&
    process.env.AI_TRIVIA_REAL_IMAGE_PUBLICATION_ENABLED
      === "true"
  );
}

async function inspectCandidate(
  candidate: HybridImageCandidate,
  input: HybridImageProductionRequest
) {
  await input.assertOwnership();

  // Compositions are already processed.
  // Avoid cropping or recompressing panels.
  const processed =
    candidate.processedComposition ??
    await processTriviaImage(candidate.image);

  await input.assertOwnership();

  let verification: TriviaImageVerification;

  if (
    candidate.sourceType === "INTERNAL_GRAPHIC" &&
    candidate.image.model ===
      "sportyfanz-neutral-svg-v1" &&
    candidate.provenance === null
  ) {
    // Fixed, application-controlled abstract
    // artwork contains no question-dependent
    // subjects, text, equipment or answer clues.
    verification = {
      verified: true,
      reason: "CONTROLLED_NEUTRAL_GRAPHIC",
      model: "sportyfanz-neutral-policy-v1",
      checkedAt: new Date().toISOString(),
    };
  } else {
    verification = await withOptionalTriviaBudget(
      () => verifyTriviaImage(
        processed,
        input.verification,
        {
          sourceType: candidate.sourceType,
          provenance: candidate.provenance,
        }
      )
    );
  }

  await input.assertOwnership();

  return {
    processed,
    verification,
  };
}

export async function generateVerifiedTriviaImage(
  input: HybridImageProductionRequest
) {
  if (
    input.generation.kind !==
      input.verification.kind
  ) {
    throw new Error(
      "IMAGE_REQUEST_KIND_MISMATCH"
    );
  }

  const config = getHybridImageConfig();

  // Once ownership validation fails,
  // this operation must never resume.
  const originalAssertOwnership =
    input.assertOwnership;

  let ownershipFailed = false;
  let ownershipError: unknown;

  input = {
    ...input,

    assertOwnership: async () => {
      if (ownershipFailed) {
        throw ownershipError;
      }

      try {
        await originalAssertOwnership();
      } catch (error) {
        ownershipFailed = true;
        ownershipError = error;
        throw error;
      }
    },
  };

  await input.assertOwnership();

  let candidate =
    await createHybridImageCandidate(input);

  // Real-image publication remains gated
  // until attribution is exposed to fans.
  if (
    candidate.sourceType === "REAL_IMAGE" &&
    !realImageStorageAllowed()
  ) {
    candidate =
      await createNeutralImageFallback(
        "REAL_IMAGE_ATTRIBUTION_NOT_ENABLED"
      );
  }

  if (candidate.sourceType === "REAL_IMAGE") {
    const safe =
      input.verification.kind === "QUESTION" &&
      isValidTriviaPhotoProvenance(
        candidate.provenance,
        input.verification.question
      );

    if (!safe) {
      await input.assertOwnership();

      if (!getHybridImageConfig().internalImagesEnabled) {
        throw new Error(
          "INVALID_TRIVIA_PHOTO_PROVENANCE"
        );
      }

      candidate =
        await createNeutralImageFallback(
          "INVALID_TRIVIA_PHOTO_PROVENANCE"
        );
    }
  }

  let inspected:
    Awaited<ReturnType<typeof inspectCandidate>>;

  try {
    inspected = await inspectCandidate(
      candidate,
      input
    );
  } catch (error) {
    // Recheck ownership before any fallback.
    // A disabled worker or lost lease must
    // never continue to image storage.
    await input.assertOwnership();

    if (
      !config.internalImagesEnabled ||
      candidate.image.model ===
        "sportyfanz-neutral-svg-v1"
    ) {
      throw error;
    }

    candidate =
      await createNeutralImageFallback(
        "IMAGE_VERIFICATION_UNAVAILABLE"
      );

    inspected = await inspectCandidate(
      candidate,
      input
    );
  }

  if (!inspected.verification.verified) {
    if (!config.internalImagesEnabled) {
      throw new Error(
        "TRIVIA_IMAGE_VERIFICATION_FAILED"
      );
    }

    await input.assertOwnership();

    candidate =
      await createNeutralImageFallback(
        "IMAGE_REJECTED_BY_VERIFIER"
      );

    inspected = await inspectCandidate(
      candidate,
      input
    );
  }

  if (!inspected.verification.verified) {
    throw new Error(
      "TRIVIA_IMAGE_VERIFICATION_FAILED"
    );
  }

  await input.assertOwnership();

  // Retrieval or publication may have been
  // disabled during visual verification.
  // Never upload a real photograph in that case.
  if (
    candidate.sourceType === "REAL_IMAGE" &&
    !realImageStorageAllowed()
  ) {
    if (!getHybridImageConfig().internalImagesEnabled) {
      throw new Error(
        "REAL_IMAGE_STORAGE_DISABLED"
      );
    }

    candidate =
      await createNeutralImageFallback(
        "REAL_IMAGE_STORAGE_DISABLED"
      );

    inspected = await inspectCandidate(
      candidate,
      input
    );

    if (
      !inspected.verification.verified ||
      candidate.sourceType !== "INTERNAL_GRAPHIC" ||
      candidate.provenance !== null
    ) {
      throw new Error(
        "INVALID_NEUTRAL_IMAGE_FALLBACK"
      );
    }

    await input.assertOwnership();
  }

  if (
    candidate.sourceType === "REAL_IMAGE" &&
    (
      input.verification.kind !== "QUESTION" ||
      !isValidTriviaPhotoProvenance(
        candidate.provenance,
        input.verification.question
      )
    )
  ) {
    throw new Error(
      "INVALID_TRIVIA_PHOTO_PROVENANCE_BEFORE_UPLOAD"
    );
  }

  const {
    processed,
    verification,
  } = inspected;

  if (
    !Buffer.isBuffer(processed.bytes) ||
    processed.bytes.length < 1 ||
    processed.bytes.length > 1048576 ||
    processed.sizeBytes !== processed.bytes.length ||
    processed.mimeType !== "image/webp" ||
    !Number.isSafeInteger(processed.width) ||
    !Number.isSafeInteger(processed.height) ||
    processed.width < 320 ||
    processed.width > 1200 ||
    processed.height < 180 ||
    processed.height > 675
  ) {
    throw new Error(
      "INVALID_PROCESSED_TRIVIA_IMAGE"
    );
  }

  const fingerprint = createHash("sha256")
    .update(processed.bytes)
    .digest("hex");

  const file = new File(
    [new Uint8Array(processed.bytes)],
    "verified-ai-trivia.webp",
    {
      type: processed.mimeType,
    }
  );

  // Last synchronous policy check before
  // initiating the external storage operation.
  if (
    candidate.sourceType === "REAL_IMAGE" &&
    !realImageStorageAllowed()
  ) {
    throw new Error(
      "REAL_IMAGE_STORAGE_DISABLED"
    );
  }

  const imageUrl =
    await uploadVerifiedTriviaImageToQServers(
      file
    );

  await input.assertOwnership();

  if (
    !/^https:\/\/www\.sportyfanz\.com\/uploads\/sportyfanz\/trivia\/[0-9a-f-]{36}\.(jpg|png|webp)$/.test(
      imageUrl
    )
  ) {
    throw new Error(
      "INVALID_VERIFIED_IMAGE_URL"
    );
  }

  // An upload already in progress cannot be
  // recalled here. Prevent its publication
  // if the policy changed during storage.
  if (
    candidate.sourceType === "REAL_IMAGE" &&
    !realImageStorageAllowed()
  ) {
    throw new Error(
      "REAL_IMAGE_PUBLICATION_DISABLED_AFTER_UPLOAD"
    );
  }

  return {
    imageUrl,
    fingerprint,
    sizeBytes: processed.sizeBytes,
    width: processed.width,
    height: processed.height,

    generationModel: candidate.image.model,
    verificationModel: verification.model,

    sourceType: candidate.sourceType,
    provenance: candidate.provenance,
    fallbackReason: candidate.fallbackReason,

    verified: true as const,

    previewSafe:
      input.verification.kind === "QUESTION" &&
      verification.previewSafe === true,

    previewQuestionFingerprint:
      input.verification.kind === "QUESTION" &&
      verification.previewSafe === true
        ? createTriviaPreviewFingerprint(
            input.verification.question
          )
        : null,

    previewImageSelection:
      input.verification.kind === "QUESTION" &&
      verification.previewSafe === true &&
      candidate.sourceType === "REAL_IMAGE" &&
      Array.isArray(candidate.provenance)
        ? input.verification.question.imageSelection ?? null
        : null,

    verifiedAt: verification.checkedAt,
  };
}
