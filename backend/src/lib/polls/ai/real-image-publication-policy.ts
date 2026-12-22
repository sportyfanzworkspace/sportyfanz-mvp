import "server-only";

import {
  isPollRealImageEnabled,
} from "./real-image-config";

import {
  getVerifiedPollImageSelection,
} from "./verified-subject-policy";

import type {
  GeneratedPollContent,
  PollContentVerificationResult,
  PollImageManifest,
} from "./types";

const LICENSES: Record<string, string> = {
  "CC0":
    "https://creativecommons.org/publicdomain/zero/1.0/",
  "CC BY 4.0":
    "https://creativecommons.org/licenses/by/4.0/",
  "CC BY 3.0":
    "https://creativecommons.org/licenses/by/3.0/",
};

function validText(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= 1000 &&
    !/[\u0000-\u001f\u007f]/.test(value)
  );
}

function validUrl(
  value: unknown,
  hostname: string,
  pathPrefix: string
): boolean {
  if (!validText(value)) return false;

  try {
    const url = new URL(value);

    return (
      url.protocol === "https:" &&
      url.hostname === hostname &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.hash &&
      url.pathname.startsWith(pathPrefix)
    );
  } catch {
    return false;
  }
}

export function assertRealPollImagePublication(
  image: PollImageManifest,
  content: GeneratedPollContent,
  verification: PollContentVerificationResult
): void {
  if (image.source !== "REAL_IMAGE") {
    if (image.realImageEvidence !== undefined) {
      throw new Error(
        "UNEXPECTED_REAL_IMAGE_EVIDENCE"
      );
    }

    return;
  }

  if (!isPollRealImageEnabled()) {
    throw new Error(
      "REAL_IMAGE_PUBLICATION_DISABLED"
    );
  }

  const evidence = image.realImageEvidence;

  const approved =
    getVerifiedPollImageSelection(
      content,
      verification
    );

  if (
    !evidence ||
    approved.mode === "GENERAL_SPORT" ||
    evidence.source !== "REAL_IMAGE" ||
    evidence.model !== "wikimedia-commons" ||
    evidence.mode !== approved.mode ||
    JSON.stringify(evidence.selection) !==
      JSON.stringify(approved) ||
    !Array.isArray(evidence.provenance) ||
    evidence.provenance.length !==
      approved.subjects.length ||
    evidence.visualVerification?.verified !== true ||
    typeof evidence.visualVerification
      .verificationModel !== "string" ||
    !/^gemini-[a-z0-9][a-z0-9.-]{0,100}$/i.test(
      evidence.visualVerification.verificationModel
    ) ||
    !Number.isFinite(
      Date.parse(
        evidence.visualVerification.verifiedAt
      )
    )
  ) {
    throw new Error(
      "INVALID_REAL_IMAGE_PUBLICATION_EVIDENCE"
    );
  }

  const sources = new Set<string>();
  const images = new Set<string>();

  for (
    let index = 0;
    index < approved.subjects.length;
    index++
  ) {
    const subject = approved.subjects[index];
    const photo = evidence.provenance[index];

    if (
      !photo ||
      photo.sourceType !== "REAL_IMAGE" ||
      photo.provider !== "WIKIMEDIA_COMMONS" ||
      photo.subjectName !== subject.name ||
      photo.subjectType !== subject.type ||
      !validText(photo.author) ||
      !validText(photo.title) ||
      !Object.hasOwn(LICENSES, photo.license) ||
      LICENSES[photo.license] !== photo.licenseUrl ||
      !validUrl(
        photo.sourceUrl,
        "commons.wikimedia.org",
        "/wiki/File:"
      ) ||
      !validUrl(
        photo.imageUrl,
        "upload.wikimedia.org",
        "/wikipedia/commons/"
      ) ||
      ![
        "image/jpeg",
        "image/png",
        "image/webp",
      ].includes(photo.mimeType) ||
      sources.has(photo.sourceUrl) ||
      images.has(photo.imageUrl)
    ) {
      throw new Error(
        "INVALID_REAL_IMAGE_PUBLICATION_PROVENANCE"
      );
    }

    sources.add(photo.sourceUrl);
    images.add(photo.imageUrl);
  }

  const expectedAttribution =
    evidence.provenance
      .map(photo =>
        [
          photo.title,
          `Author: ${photo.author}`,
          `Licence: ${photo.license}`,
          photo.licenseUrl,
          `Source: ${photo.sourceUrl}`,
        ].join(" | ")
      )
      .join("\n") +
    "\nResized and formatted for SportyFanz.";

  if (
    image.imageAttribution !==
      expectedAttribution ||
    expectedAttribution.length > 2000
  ) {
    throw new Error(
      "INVALID_REAL_IMAGE_PUBLICATION_ATTRIBUTION"
    );
  }
}
