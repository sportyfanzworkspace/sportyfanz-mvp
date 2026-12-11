export const TRIVIA_IMAGE_SOURCE_TYPES = [
  "REAL_IMAGE",
  "INTERNAL_GRAPHIC",
  "GENERATIVE_AI",
] as const;

export type TriviaImageSourceType =
  typeof TRIVIA_IMAGE_SOURCE_TYPES[number];

export const TRIVIA_IMAGE_SUBJECT_TYPES = [
  "PLAYER",
  "COACH",
  "MANAGER",
  "TEAM",
  "STADIUM",
  "COMPETITION",
  "GENERAL_SPORT",
  "MULTISPORT",
] as const;

export type TriviaImageSubjectType =
  typeof TRIVIA_IMAGE_SUBJECT_TYPES[number];

export function getHybridImageConfig() {
  const mode =
    process.env.AI_TRIVIA_IMAGE_MODE?.trim() ||
    "HYBRID";

  if (
    !["HYBRID", "INTERNAL", "GENERATIVE"].includes(mode)
  ) {
    throw new Error("INVALID_TRIVIA_IMAGE_MODE");
  }

  const realImagesEnabled =
    process.env.AI_TRIVIA_REAL_IMAGES_ENABLED !== "false";

  const internalImagesEnabled =
    process.env.AI_TRIVIA_INTERNAL_IMAGES_ENABLED !== "false";

  const generativeImagesEnabled =
    process.env.AI_TRIVIA_GENERATIVE_IMAGES_ENABLED === "true";

  if (
    mode === "GENERATIVE" &&
    !generativeImagesEnabled
  ) {
    throw new Error(
      "GENERATIVE_TRIVIA_IMAGES_DISABLED"
    );
  }

  if (
    mode === "INTERNAL" &&
    !internalImagesEnabled
  ) {
    throw new Error(
      "INTERNAL_TRIVIA_IMAGES_DISABLED"
    );
  }

  if (
    mode === "HYBRID" &&
    !internalImagesEnabled
  ) {
    throw new Error(
      "HYBRID_IMAGE_FALLBACK_REQUIRED"
    );
  }

  return {
    mode,
    realImagesEnabled,
    internalImagesEnabled,
    generativeImagesEnabled,

    width: 1200,
    height: 675,

    maxProcessedBytes: 1024 * 1024,
    maxDownloadBytes: 8 * 1024 * 1024,

    retrievalTimeoutMs: 10000,

    maxCandidates: 5,

    requireExplicitLicense: true,
    requireAnswerProtection: true,
  } as const;
}
