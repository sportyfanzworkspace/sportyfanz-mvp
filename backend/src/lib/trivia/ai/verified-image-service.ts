import "server-only";

import {
  createHash,
} from "node:crypto";

import {
  uploadImageToQServers,
} from "@/lib/uploads/qservers-ftps";

import {
  generateTriviaImage,
  type TriviaImageRequest,
} from "./image-generator";

import {
  processTriviaImage,
} from "./image-processor";

import {
  verifyTriviaImage,
  type TriviaImageVerificationRequest,
} from "./image-verifier";

type VerifiedImageRequest = {
  generation: TriviaImageRequest;
  verification: TriviaImageVerificationRequest;

  // Worker ownership must be checked before
  // each expensive operation and upload.
  assertOwnership: () => Promise<void>;
};

export async function generateVerifiedTriviaImage(
  input: VerifiedImageRequest
) {
  if (
    input.generation.kind !==
      input.verification.kind
  ) {
    throw new Error(
      "IMAGE_REQUEST_KIND_MISMATCH"
    );
  }

  await input.assertOwnership();

  const generated =
    await generateTriviaImage(
      input.generation
    );

  const processed =
    await processTriviaImage(generated);

  await input.assertOwnership();

  const verification =
    await verifyTriviaImage(
      processed,
      input.verification
    );

  if (!verification.verified) {
    throw new Error(
      "TRIVIA_IMAGE_VERIFICATION_FAILED"
    );
  }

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
    generationModel: generated.model,
    verificationModel: verification.model,
    verified: true as const,
    verifiedAt: verification.checkedAt,
  };
}
