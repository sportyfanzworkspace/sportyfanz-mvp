import "server-only";

import {
  canonicalTriviaPhotoSource,
  canonicalTriviaPhotoImage,
} from "./photo-identity-service";

import { createHash } from "node:crypto";

import {
  getHybridImageConfig,
} from "./hybrid-image-config";

import {
  validateTriviaImageSelection,
  toSelectedTriviaSubject,
} from "./image-selection-service";

import {
  searchLicensedSportsImages,
  downloadLicensedSportsImage,
  type LicensedSportsImage,
} from "./wikimedia-image-service";

import {
  composeTriviaPhotographs,
  type TriviaCompositionPhoto,
} from "./photo-composition-service";

import {
  hasAttributionAnswerClue,
} from "./image-publication-policy";

import type {
  GeneratedTriviaQuestion,
} from "./types";

const MAX_DOWNLOAD_ATTEMPTS_PER_SUBJECT = 2;
const MAX_TOTAL_DOWNLOAD_ATTEMPTS = 8;
const MAX_RETRIEVAL_DURATION_MS = 120000;

function realImagesAvailable(): boolean {
  const config = getHybridImageConfig();

  return (
    config.mode === "HYBRID" &&
    config.realImagesEnabled &&
    process.env.AI_TRIVIA_REAL_IMAGE_PUBLICATION_ENABLED
      === "true"
  );
}

function safePhotoAttribution(
  photo: LicensedSportsImage,
  question: GeneratedTriviaQuestion
): boolean {
  try {
    return !hasAttributionAnswerClue(
      [
        photo.title,
        photo.author,
        photo.license,
        photo.attribution,
        decodeURIComponent(photo.sourceUrl),
        decodeURIComponent(photo.imageUrl),
      ].join(" "),
      question
    );
  } catch {
    return false;
  }
}

export async function selectRealTriviaPhotographs(
  question: GeneratedTriviaQuestion,
  assertOwnership: () => Promise<void>
) {
  if (!realImagesAvailable()) {
    return null;
  }

  const selection =
    validateTriviaImageSelection(
      question.imageSelection,
      question
    );

  if (selection.mode === "GENERAL_SPORT") {
    return null;
  }

  const deadline =
    Date.now() + MAX_RETRIEVAL_DURATION_MS;

  const photos: TriviaCompositionPhoto[] = [];

  const usedSources = new Set<string>();
  const usedImages = new Set<string>();
  const usedHashes = new Set<string>();

  let totalAttempts = 0;

  for (const subject of selection.subjects) {
    await assertOwnership();

    if (
      !realImagesAvailable() ||
      Date.now() >= deadline
    ) {
      return null;
    }

    let candidates: LicensedSportsImage[] = [];

    try {
      candidates =
        await searchLicensedSportsImages(
          toSelectedTriviaSubject(
            subject,
            question
          )
        );
    } catch {
      // Retrieval failure is recoverable.
      // Ownership is rechecked below.
    }

    await assertOwnership();

    let selected = false;
    let subjectAttempts = 0;

    for (const candidate of candidates) {
      if (
        subjectAttempts >=
          MAX_DOWNLOAD_ATTEMPTS_PER_SUBJECT ||
        totalAttempts >=
          MAX_TOTAL_DOWNLOAD_ATTEMPTS ||
        Date.now() >= deadline ||
        !realImagesAvailable()
      ) {
        break;
      }

      const sourceKey =
        canonicalTriviaPhotoSource(
          candidate.sourceUrl
        );

      const imageKey =
        canonicalTriviaPhotoImage(
          candidate.imageUrl
        );

      if (
        !sourceKey ||
        !imageKey ||
        candidate.subjectName !== subject.name ||
        candidate.subjectType !== subject.type ||
        usedSources.has(sourceKey) ||
        usedImages.has(imageKey) ||
        !safePhotoAttribution(candidate, question)
      ) {
        continue;
      }

      await assertOwnership();

      subjectAttempts++;
      totalAttempts++;

      let downloaded:
        Awaited<
          ReturnType<typeof downloadLicensedSportsImage>
        > | null = null;

      try {
        downloaded =
          await downloadLicensedSportsImage(
            candidate
          );
      } catch {
        // Try another eligible licensed candidate.
      }

      await assertOwnership();

      if (!downloaded) {
        continue;
      }

      const hash = createHash("sha256")
        .update(downloaded.bytes)
        .digest("hex");

      if (usedHashes.has(hash)) {
        continue;
      }

      photos.push({
        subject,
        provenance: candidate,
        bytes: downloaded.bytes,
        mimeType: downloaded.mimeType,
      });

      usedSources.add(sourceKey);
      usedImages.add(imageKey);
      usedHashes.add(hash);

      selected = true;
      break;
    }

    // Never publish a partial comparison.
    if (!selected) {
      return null;
    }
  }

  await assertOwnership();

  if (
    !realImagesAvailable() ||
    Date.now() >= deadline
  ) {
    return null;
  }

  const composed =
    await composeTriviaPhotographs(
      selection,
      photos
    );

  await assertOwnership();

  if (
    !realImagesAvailable() ||
    Date.now() >= deadline
  ) {
    return null;
  }

  return {
    ...composed,
    selection,
  };
}
