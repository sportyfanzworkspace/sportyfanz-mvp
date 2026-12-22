import "server-only";

import {
  AI_TRIVIA_SPORTS,
} from "./config";

import {
  createTriviaPreviewFingerprint,
  type PreviewFingerprintQuestion,
} from "./image-preview-fingerprint";

import {
  readPublicImageAttribution,
  type TriviaImageAttribution,
} from "./image-attribution-service";

import {
  hasAttributionAnswerClue,
  isPublishableTriviaImage,
} from "./image-publication-policy";

import type {
  GeneratedTriviaQuestion,
} from "./types";

export type PreviewQuestion =
  PreviewFingerprintQuestion;

export type TriviaImagePreview = {
  previewImageUrl: string;
  previewImageAttribution:
    TriviaImageAttribution | null;
};

function normalize(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

export function readApprovedTriviaImagePreview(
  value: unknown,
  expectedImageUrl: string,
  question: PreviewQuestion,
  originalQuestion?: GeneratedTriviaQuestion
): TriviaImagePreview | null {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return null;
  }

  const image =
    value as Record<string, unknown>;

  // Preview approval belongs to the original
  // verified automated question.
  if (
    !originalQuestion ||
    typeof originalQuestion.sport !== "string" ||
    !AI_TRIVIA_SPORTS.includes(
      originalQuestion.sport
    ) ||
    ![
      question.question,
      question.optionA,
      question.optionB,
      question.optionC,
      question.optionD,
      originalQuestion.question,
      originalQuestion.optionA,
      originalQuestion.optionB,
      originalQuestion.optionC,
      originalQuestion.optionD,
    ].every(
      field =>
        typeof field === "string" &&
        Boolean(field.trim())
    ) ||
    createTriviaPreviewFingerprint(originalQuestion) !==
      createTriviaPreviewFingerprint(question)
  ) {
    return null;
  }

  if (
    image.verified !== true ||
    image.previewSafe !== true ||
    !["A", "B", "C", "D"].includes(
      question.correctOption
    ) ||
    image.previewQuestionFingerprint !==
      createTriviaPreviewFingerprint(question) ||
    image.imageUrl !== expectedImageUrl ||
    !/^https:\/\/www\.sportyfanz\.com\/uploads\/sportyfanz\/trivia\/[0-9a-f-]{36}\.(jpg|png|webp)$/.test(
      expectedImageUrl
    ) ||
    typeof image.fingerprint !== "string" ||
    !/^[0-9a-f]{64}$/.test(image.fingerprint) ||
    typeof image.verifiedAt !== "string" ||
    !Number.isFinite(Date.parse(image.verifiedAt)) ||
    typeof image.sizeBytes !== "number" ||
    !Number.isSafeInteger(image.sizeBytes) ||
    image.sizeBytes < 1 ||
    image.sizeBytes > 1048576 ||
    typeof image.width !== "number" ||
    !Number.isSafeInteger(image.width) ||
    image.width < 320 ||
    image.width > 1200 ||
    typeof image.height !== "number" ||
    !Number.isSafeInteger(image.height) ||
    image.height < 180 ||
    image.height > 675 ||
    typeof image.generationModel !== "string" ||
    !image.generationModel.trim() ||
    typeof image.verificationModel !== "string" ||
    !image.verificationModel.trim()
  ) {
    return null;
  }

  if (
    image.sourceType === "INTERNAL_GRAPHIC" ||
    image.sourceType === "GENERATIVE_AI"
  ) {
    if (image.provenance !== null) {
      return null;
    }

    return {
      previewImageUrl: expectedImageUrl,
      previewImageAttribution: null,
    };
  }

  if (
    image.sourceType !== "REAL_IMAGE" ||
    process.env.AI_TRIVIA_REAL_IMAGE_PUBLICATION_ENABLED
      !== "true"
  ) {
    return null;
  }

  // Real photograph previews must retain
  // their original approved subject selection.
  if (
    !image.previewImageSelection ||
    !Array.isArray(image.provenance)
  ) {
    return null;
  }

  if (
    !originalQuestion.imageSelection ||
    JSON.stringify(image.previewImageSelection) !==
      JSON.stringify(originalQuestion.imageSelection)
  ) {
    return null;
  }

  const publicationQuestion = originalQuestion;

  if (
    !isPublishableTriviaImage(
      image,
      publicationQuestion
    )
  ) {
    return null;
  }

  const attribution =
    readPublicImageAttribution(
      image,
      expectedImageUrl
    );

  if (!attribution) {
    return null;
  }

  const photographs =
    Array.isArray(image.provenance)
      ? image.provenance
      : [image.provenance];

  if (
    photographs.length < 1 ||
    photographs.length > 4
  ) {
    return null;
  }

  for (const photo of photographs) {
    if (
      !photo ||
      typeof photo !== "object" ||
      Array.isArray(photo)
    ) {
      return null;
    }

    try {
      const metadata = [
        photo.title,
        photo.author,
        photo.license,
        photo.attribution,
        decodeURIComponent(photo.sourceUrl),
        decodeURIComponent(photo.imageUrl),
      ].filter(
        value => typeof value === "string"
      ).join(" ");

      if (
        hasAttributionAnswerClue(
          metadata,
          originalQuestion
        )
      ) {
        return null;
      }

      const normalizedQuestion =
        normalize(question.question);

      if (
        normalizedQuestion &&
        normalize(metadata).includes(
          normalizedQuestion
        )
      ) {
        return null;
      }
    } catch {
      return null;
    }
  }

  return {
    previewImageUrl: expectedImageUrl,
    previewImageAttribution: attribution,
  };
}
