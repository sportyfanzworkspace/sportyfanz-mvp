import "server-only";

import {
  readPublicImageAttribution,
} from "./image-attribution-service";

import type {
  GeneratedTriviaQuestion,
} from "./types";

function normalize(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function hasAttributionAnswerClue(
  attribution: string,
  question: GeneratedTriviaQuestion
): boolean {
  const text = " " + normalize(attribution) + " ";

  const options = [
    question.optionA,
    question.optionB,
    question.optionC,
    question.optionD,
  ];

  // Conservative protection: reject references
  // to any option, not just the correct answer.
  return options.some(option => {
    const normalized = normalize(option);

    return Boolean(normalized) &&
      text.includes(" " + normalized + " ");
  });
}

export function isPublishableTriviaImage(
  value: unknown,
  question?: GeneratedTriviaQuestion
): boolean {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return false;
  }

  const image =
    value as Record<string, unknown>;

  if (
    image.verified !== true ||
    typeof image.imageUrl !== "string" ||
    !/^https:\/\/www\.sportyfanz\.com\/uploads\/sportyfanz\/trivia\/[0-9a-f-]{36}\.(jpg|png|webp)$/.test(
      image.imageUrl
    )
  ) {
    return false;
  }

  if (
    image.sourceType === "INTERNAL_GRAPHIC" ||
    image.sourceType === "GENERATIVE_AI"
  ) {
    return image.provenance === null;
  }

  if (
    image.sourceType !== "REAL_IMAGE" ||
    !question ||
    process.env.AI_TRIVIA_REAL_IMAGE_PUBLICATION_ENABLED
      !== "true"
  ) {
    return false;
  }

  const attribution =
    readPublicImageAttribution(
      image,
      image.imageUrl
    );

  if (!attribution) {
    return false;
  }

  let decodedSource: string;

  try {
    decodedSource = decodeURIComponent(
      attribution.sourceUrl
    );
  } catch {
    return false;
  }

  return !hasAttributionAnswerClue(
    [
      attribution.title,
      attribution.author,
      attribution.license,
      decodedSource,
    ].join(" "),
    question
  );
}
