import "server-only";

import {
  canonicalTriviaPhotoSource,
  canonicalTriviaPhotoImage,
} from "./photo-identity-service";

import {
  readTriviaPhotoProvenance,
} from "./image-attribution-service";

import type {
  GeneratedTriviaQuestion,
} from "./types";

import {
  validateTriviaImageSelection,
} from "./image-selection-service";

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

  return isValidTriviaPhotoProvenance(
    image.provenance,
    question
  );
}

export function isValidTriviaPhotoProvenance(
  value: unknown,
  question: GeneratedTriviaQuestion
): boolean {
  if (
    !question ||
    typeof question !== "object" ||
    ![
      question.question,
      question.optionA,
      question.optionB,
      question.optionC,
      question.optionD,
    ].every(
      field =>
        typeof field === "string" &&
        field.trim().length > 0
    ) ||
    !readTriviaPhotoProvenance(value)
  ) {
    return false;
  }

  const raw = value as Record<string, unknown> |
    Record<string, unknown>[];

  const photographs = Array.isArray(raw)
    ? raw
    : [raw];

  if (
    photographs.length < 1 ||
    photographs.length > 4
  ) {
    return false;
  }

  // Modern selections must retain every
  // required subject in the original order.
  if (question.imageSelection !== undefined) {
    const selection =
      validateTriviaImageSelection(
        question.imageSelection,
        question
      );

    if (
      selection.mode === "GENERAL_SPORT" ||
      !Array.isArray(raw) ||
      selection.subjects.length !== photographs.length
    ) {
      return false;
    }

    for (
      let index = 0;
      index < photographs.length;
      index++
    ) {
      const photo = photographs[index];
      const expected = selection.subjects[index];

      if (
        !photo ||
        typeof photo !== "object" ||
        photo.subjectName !== expected.name ||
        photo.subjectType !== expected.type
      ) {
        return false;
      }
    }
  } else if (Array.isArray(raw)) {
    // Legacy jobs cannot publish a new
    // multi-photo composition without selection.
    return false;
  }

  const sourceUrls = new Set<string>();
  const imageUrls = new Set<string>();

  for (const photo of photographs) {
    if (
      !photo ||
      typeof photo !== "object" ||
      Array.isArray(photo) ||
      typeof photo.sourceUrl !== "string"
    ) {
      return false;
    }

    const sourceKey =
      canonicalTriviaPhotoSource(photo.sourceUrl);

    if (!sourceKey || sourceUrls.has(sourceKey)) {
      return false;
    }

    sourceUrls.add(sourceKey);

    if (Array.isArray(raw)) {
      if (
        photo.provider !== "WIKIMEDIA_COMMONS" ||
        photo.sourceType !== "REAL_IMAGE" ||
        typeof photo.imageUrl !== "string" ||
        typeof photo.attribution !== "string" ||
        !photo.attribution.trim() ||
        photo.attribution.length > 3000 ||
        /[<>\u0000-\u001f\u007f]/.test(
          photo.attribution
        ) ||
        typeof photo.mimeType !== "string" ||
        ![
          "image/jpeg",
          "image/png",
          "image/webp",
        ].includes(photo.mimeType)
      ) {
        return false;
      }

      try {
        const url = new URL(photo.imageUrl);

        if (
          url.protocol !== "https:" ||
          url.hostname !== "upload.wikimedia.org" ||
          url.username ||
          url.password ||
          url.port
        ) {
          return false;
        }
      } catch {
        return false;
      }

      const imageKey =
        canonicalTriviaPhotoImage(photo.imageUrl);

      if (!imageKey || imageUrls.has(imageKey)) {
        return false;
      }

      imageUrls.add(imageKey);
    }

    try {
      const metadata = [
        photo.title,
        photo.author,
        photo.license,
        photo.attribution,
        decodeURIComponent(photo.sourceUrl),
        typeof photo.imageUrl === "string"
          ? decodeURIComponent(photo.imageUrl)
          : "",
      ].filter(
        value => typeof value === "string"
      ).join(" ");

      if (
        hasAttributionAnswerClue(
          metadata,
          question
        )
      ) {
        return false;
      }
    } catch {
      return false;
    }
  }

  return true;
}
