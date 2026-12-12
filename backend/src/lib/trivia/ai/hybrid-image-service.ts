import "server-only";

import sharp from "sharp";

import {
  getHybridImageConfig,
  type TriviaImageSourceType,
} from "./hybrid-image-config";

import {
  resolveHybridImageSubject,
} from "./hybrid-subject-service";

import {
  selectRealTriviaPhotographs,
} from "./real-image-selection-service";

import type {
  ProcessedTriviaImage,
} from "./image-processor";

import {
  searchLicensedSportsImages,
  downloadLicensedSportsImage,
  type LicensedSportsImage,
} from "./wikimedia-image-service";

import {
  generateInternalTriviaImage,
} from "./internal-image-generator";

import {
  generateTriviaImage,
  type GeneratedTriviaImage,
  type TriviaImageRequest,
} from "./image-generator";

import type {
  TriviaImageVerificationRequest,
} from "./image-verifier";

export type HybridImageCandidate = {
  sourceType: TriviaImageSourceType;
  image: GeneratedTriviaImage;
  provenance:
    | LicensedSportsImage
    | LicensedSportsImage[]
    | null;

  processedComposition?: ProcessedTriviaImage;
  fallbackReason: string | null;
};

export type HybridImageProductionRequest = {
  generation: TriviaImageRequest;
  verification: TriviaImageVerificationRequest;
  assertOwnership: () => Promise<void>;
};

async function generateNeutralGraphic():
  Promise<GeneratedTriviaImage> {

  // Fixed artwork independent of the question,
  // answer, sport, options or AI image prompt.
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg"
      width="1200" height="675"
      viewBox="0 0 1200 675">
      <defs>
        <linearGradient id="bg"
          x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#062f49"/>
          <stop offset="1" stop-color="#041f32"/>
        </linearGradient>
        <radialGradient id="glow">
          <stop offset="0" stop-color="#3c94d9"
            stop-opacity=".4"/>
          <stop offset="1" stop-color="#3c94d9"
            stop-opacity="0"/>
        </radialGradient>
      </defs>

      <rect width="1200" height="675"
        fill="url(#bg)"/>

      <ellipse cx="600" cy="337"
        rx="500" ry="310" fill="url(#glow)"/>

      <g fill="none" stroke="#3c94d9"
        opacity=".35">
        <ellipse cx="600" cy="337"
          rx="400" ry="210"
          stroke-width="2"
          transform="rotate(-20 600 337)"/>
        <ellipse cx="600" cy="337"
          rx="350" ry="260"
          stroke-width="2"
          transform="rotate(25 600 337)"/>
      </g>

      <path d="M0 570 L1000 0 H1200
        L200 675 H0 Z"
        fill="#f6bd35" opacity=".08"/>

      <path d="M0 650 L1150 0"
        stroke="#f6bd35"
        stroke-width="4" opacity=".4"/>

      <path d="M45 45 H130 M45 45 V100
        M1155 630 H1070 M1155 630 V575"
        stroke="#f6bd35"
        stroke-width="4" fill="none"/>

      <rect x="0" y="665"
        width="1200" height="10"
        fill="#f6bd35"/>
    </svg>
  `;

  const bytes = await sharp(
    Buffer.from(svg),
    {
      failOn: "warning",
      limitInputPixels: 16_777_216,
    }
  )
    .webp({
      quality: 85,
      effort: 4,
    })
    .toBuffer();

  if (
    !bytes.length ||
    bytes.length > 1024 * 1024
  ) {
    throw new Error(
      "NEUTRAL_TRIVIA_IMAGE_SIZE_INVALID"
    );
  }

  return {
    bytes,
    mimeType: "image/webp",
    model: "sportyfanz-neutral-svg-v1",
    totalTokens: null,
  };
}

export async function createNeutralImageFallback(
  reason: string
): Promise<HybridImageCandidate> {
  const config = getHybridImageConfig();

  if (!config.internalImagesEnabled) {
    throw new Error(
      "INTERNAL_TRIVIA_IMAGES_DISABLED"
    );
  }

  return {
    sourceType: "INTERNAL_GRAPHIC",
    image: await generateNeutralGraphic(),
    provenance: null,
    fallbackReason: reason,
  };
}

export async function createInternalImageCandidate(
  input: HybridImageProductionRequest,
  reason: string | null = null
): Promise<HybridImageCandidate> {
  await input.assertOwnership();

  // A question image must not accidentally
  // reveal an answer through equipment,
  // colours or recognizable sporting details.
  //
  // Sport-specific artwork must pass visual
  // verification before it can be published.
  if (input.verification.kind === "QUESTION") {
    const image = await generateInternalTriviaImage({
      kind: "QUESTION",
      sport: input.verification.question.sport,
      prompt: input.generation.prompt,
    });

    return {
      sourceType: "INTERNAL_GRAPHIC",
      image,
      provenance: null,
      fallbackReason: reason,
    };
  }

  const sports = [
    ...new Set(
      input.verification.content.questions.map(
        question => question.sport
      )
    ),
  ];

  // Use actual quiz sports rather than
  // unrelated sporting illustrations.
  const image = await generateInternalTriviaImage({
    kind: "QUIZ_COVER",
    sports,
    prompt: input.generation.prompt,
  });

  return {
    sourceType: "INTERNAL_GRAPHIC",
    image,
    provenance: null,
    fallbackReason: reason,
  };
}

export async function createHybridImageCandidate(
  input: HybridImageProductionRequest
): Promise<HybridImageCandidate> {
  const config = getHybridImageConfig();

  if (
    input.generation.kind !==
      input.verification.kind
  ) {
    throw new Error(
      "HYBRID_IMAGE_REQUEST_KIND_MISMATCH"
    );
  }

  await input.assertOwnership();

  if (
    config.mode === "GENERATIVE" &&
    config.generativeImagesEnabled
  ) {
    const image = await generateTriviaImage(
      input.generation
    );

    await input.assertOwnership();

    return {
      sourceType: "GENERATIVE_AI",
      image,
      provenance: null,
      fallbackReason: null,
    };
  }

  if (
    config.mode === "HYBRID" &&
    config.realImagesEnabled &&
    process.env.AI_TRIVIA_REAL_IMAGE_PUBLICATION_ENABLED
      === "true" &&
    input.verification.kind === "QUESTION"
  ) {
    const question =
      input.verification.question;

    // Modern selections use the independent
    // Trivia photograph composition service.
    if (question.imageSelection !== undefined) {
      let composition:
        Awaited<
          ReturnType<typeof selectRealTriviaPhotographs>
        > = null;

      let ownershipFailed = false;

      const assertRetrievalOwnership = async () => {
        try {
          await input.assertOwnership();
        } catch (error) {
          ownershipFailed = true;
          throw error;
        }
      };

      try {
        composition =
          await selectRealTriviaPhotographs(
            question,
            assertRetrievalOwnership
          );
      } catch (error) {
        if (ownershipFailed) {
          throw error;
        }

        // A failed retrieval or composition
        // may fall back only after checking
        // that the worker still owns the job.
        console.warn(
          "[AI Trivia] Photograph composition unavailable"
        );
      }

      await input.assertOwnership();

      if (composition) {
        return {
          sourceType: "REAL_IMAGE",

          image: {
            bytes: composition.processed.bytes,
            mimeType: composition.processed.mimeType,
            model: composition.model,
            totalTokens: null,
          },

          processedComposition:
            composition.processed,

          provenance: composition.provenance,
          fallbackReason: null,
        };
      }

      return createInternalImageCandidate(
        input,
        "SAFE_PHOTO_COMPOSITION_UNAVAILABLE"
      );
    }

    // Retain the legacy single-subject path
    // for existing generation checkpoints.
    const subject =
      await resolveHybridImageSubject(
        input.verification.question
      );

    await input.assertOwnership();

    if (
      subject.type !== "GENERAL_SPORT" &&
      subject.type !== "MULTISPORT"
    ) {
      let candidates: LicensedSportsImage[] = [];

      try {
        candidates =
          await searchLicensedSportsImages(
            subject
          );
      } catch {
        console.warn(
          "[AI Trivia] Licensed image search unavailable"
        );
      }

      // Limit each worker operation to one
      // download attempt to control runtime.
      const candidate = candidates[0];

      if (candidate) {
        await input.assertOwnership();

        let image: GeneratedTriviaImage | null =
          null;

        try {
          image =
            await downloadLicensedSportsImage(
              candidate
            );
        } catch {
          console.warn(
            "[AI Trivia] Licensed image download failed"
          );
        }

        await input.assertOwnership();

        if (image) {
          return {
            sourceType: "REAL_IMAGE",
            image,
            provenance: candidate,
            fallbackReason: null,
          };
        }
      }

      return createInternalImageCandidate(
        input,
        "LICENSED_IMAGE_UNAVAILABLE"
      );
    }

    return createInternalImageCandidate(
      input,
      subject.reason
    );
  }

  return createInternalImageCandidate(
    input,
    "INTERNAL_IMAGE_MODE"
  );
}
