import "server-only";

import {
  withOptionalTriviaBudget,
} from "./request-budget-context";

import {
  createHash,
} from "node:crypto";

import {
  uploadImageToQServers,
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
  hasAttributionAnswerClue,
} from "./image-publication-policy";

async function inspectCandidate(
  candidate: HybridImageCandidate,
  input: HybridImageProductionRequest
) {
  await input.assertOwnership();

  const processed =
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

  await input.assertOwnership();

  let candidate =
    await createHybridImageCandidate(input);

  // Real-image publication remains gated
  // until attribution is exposed to fans.
  if (
    candidate.sourceType === "REAL_IMAGE" &&
    process.env.AI_TRIVIA_REAL_IMAGE_PUBLICATION_ENABLED
      !== "true"
  ) {
    candidate =
      await createNeutralImageFallback(
        "REAL_IMAGE_ATTRIBUTION_NOT_ENABLED"
      );
  }

  if (
    candidate.sourceType === "REAL_IMAGE" &&
    input.verification.kind === "QUESTION"
  ) {
    const provenance = candidate.provenance;

    let safe = false;

    if (provenance) {
      try {
        safe = !hasAttributionAnswerClue(
          [
            provenance.title,
            provenance.author,
            provenance.license,
            provenance.attribution,
            decodeURIComponent(provenance.sourceUrl),
          ].join(" "),
          input.verification.question
        );
      } catch {
        safe = false;
      }
    }

    if (!safe) {
      await input.assertOwnership();

      candidate =
        await createNeutralImageFallback(
          "ATTRIBUTION_ANSWER_PROTECTION"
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

  const {
    processed,
    verification,
  } = inspected;

  await input.assertOwnership();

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

  const imageUrl =
    await uploadImageToQServers(
      file,
      "trivia"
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
    verifiedAt: verification.checkedAt,
  };
}
