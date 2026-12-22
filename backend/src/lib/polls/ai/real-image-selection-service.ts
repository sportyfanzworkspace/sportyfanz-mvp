import "server-only";

import {
  isPollRealImageEnabled,
} from "./real-image-config";

import {
  resolvePollImageSelection,
} from "./hybrid-subject-service";

import {
  searchLicensedPollImages,
  downloadLicensedPollImage,
} from "./wikimedia-image-service";

import {
  composePollPhotographs,
  type PollCompositionPhoto,
} from "./photo-composition-service";

import {
  verifyRealPollImage,
} from "./real-image-verifier";

import type {
  GeneratedPollContent,
  PollContentVerificationResult,
} from "./types";

export async function selectRealPollImage(
  content: GeneratedPollContent,
  verification: PollContentVerificationResult,
  assertOwnership: () => Promise<void>
) {
  if (!isPollRealImageEnabled()) {
    return null;
  }

  await assertOwnership();

  const selection =
    await resolvePollImageSelection(
      content,
      verification,
      assertOwnership
    );

  if (selection.mode === "GENERAL_SPORT") {
    return null;
  }

  const photos: PollCompositionPhoto[] = [];

  const usedSources = new Set<string>();
  const usedImages = new Set<string>();

  for (const subject of selection.subjects) {
    await assertOwnership();

    const candidates =
      await searchLicensedPollImages(subject);

    await assertOwnership();

    let selected: PollCompositionPhoto | null = null;

    for (const candidate of candidates) {
      if (
        usedSources.has(candidate.sourceUrl) ||
        usedImages.has(candidate.imageUrl)
      ) {
        continue;
      }

      await assertOwnership();

      try {
        const downloaded =
          await downloadLicensedPollImage(candidate);

        selected = {
          subject,
          provenance: candidate,
          bytes: downloaded.bytes,
          mimeType: downloaded.mimeType,
        };

      } catch {
        selected = null;
      }

      await assertOwnership();

      if (selected) {
        break;
      }
    }

    // Never publish an incomplete comparison.
    if (!selected) {
      return null;
    }

    photos.push(selected);

    usedSources.add(
      selected.provenance.sourceUrl
    );

    usedImages.add(
      selected.provenance.imageUrl
    );
  }

  await assertOwnership();

  const composed =
    await composePollPhotographs(
      selection,
      photos
    );

  const attribution = composed.provenance
    .map(photo =>
      [
        photo.title,
        `Author: ${photo.author}`,
        `Licence: ${photo.license}`,
        photo.licenseUrl,
        `Source: ${photo.sourceUrl}`,
      ].join(" | ")
    )
    .join("\n");

  const imageAttribution =
    attribution +
    "\nResized and formatted for SportyFanz.";

  // Do not truncate required photograph credits.
  if (
    !attribution.trim() ||
    imageAttribution.length > 2000
  ) {
    return null;
  }

  await assertOwnership();

  const visualVerification =
    await verifyRealPollImage(
      content,
      selection,
      composed
    );

  await assertOwnership();

  if (
    visualVerification.verified !== true ||
    !isPollRealImageEnabled()
  ) {
    return null;
  }

  return {
    ...composed,
    selection,
    imageAttribution,
    visualVerification,
  };
}
