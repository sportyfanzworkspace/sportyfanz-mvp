import "server-only";

import {
  createPollVerificationFingerprint,
} from "./content-fingerprint";

import {
  neutralPollImageSelection,
  validatePollImageSelection,
  type PollImageSelection,
} from "./image-subject-service";

import type {
  GeneratedPollContent,
  PollContentVerificationResult,
} from "./types";

export function getVerifiedPollImageSelection(
  content: GeneratedPollContent,
  verification: PollContentVerificationResult
): PollImageSelection {
  const neutral = neutralPollImageSelection();

  if (
    verification.verified !== true ||
    verification.rejectionCode ||
    verification.verificationMethod !==
      "POLL_AI_EDITORIAL_VERIFICATION_V1" ||
    content.imageSelection === undefined ||
    verification.contentFingerprint !==
      createPollVerificationFingerprint(content)
  ) {
    return neutral;
  }

  try {
    const record = JSON.parse(
      verification.verificationData
    );

    if (
      !record ||
      record.version !== 2 ||
      record.imageSubjectsApproved !== true
    ) {
      return neutral;
    }

    const selection =
      validatePollImageSelection(
        content.imageSelection,
        content
      );

    if (
      JSON.stringify(selection) !==
        JSON.stringify(content.imageSelection)
    ) {
      return neutral;
    }

    return selection;

  } catch {
    return neutral;
  }
}
