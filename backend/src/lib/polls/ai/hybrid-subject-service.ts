import "server-only";

import {
  isPollRealImageEnabled,
} from "./real-image-config";

import {
  findPollDiscoverySubjects,
} from "./discovery-image-service";

import {
  getVerifiedPollImageSelection,
} from "./verified-subject-policy";

import {
  neutralPollImageSelection,
  normalizePollImageSubject,
  type PollImageSelection,
  type PollImageSubject,
} from "./image-subject-service";

import type {
  GeneratedPollContent,
  PollContentVerificationResult,
} from "./types";

function subjectCategory(
  subject: PollImageSubject
): string {
  return (
    subject.type === "MANAGER" ||
    subject.type === "COACH"
  )
    ? "COACHING"
    : subject.type;
}

function sameSubject(
  left: PollImageSubject,
  right: PollImageSubject
): boolean {
  return (
    subjectCategory(left) ===
      subjectCategory(right) &&
    normalizePollImageSubject(left.name) ===
      normalizePollImageSubject(right.name)
  );
}

export function reconcilePollImageSelection(
  discovery: PollImageSubject[],
  proposed: PollImageSelection
): PollImageSelection {
  if (proposed.mode === "GENERAL_SPORT") {
    return neutralPollImageSelection();
  }

  // Every known Discovery entity must be
  // represented in the proposed selection.
  // Conflicting or omitted entities trigger
  // the neutral fallback.
  if (
    discovery.some(known =>
      !proposed.subjects.some(subject =>
        sameSubject(known, subject)
      )
    )
  ) {
    return neutralPollImageSelection();
  }

  return proposed;
}

export async function resolvePollImageSelection(
  content: GeneratedPollContent,
  verification: PollContentVerificationResult,
  assertOwnership: () => Promise<void>
): Promise<PollImageSelection> {
  if (!isPollRealImageEnabled()) {
    return neutralPollImageSelection();
  }

  await assertOwnership();

  const proposed =
    getVerifiedPollImageSelection(
      content,
      verification
    );

  if (proposed.mode === "GENERAL_SPORT") {
    return proposed;
  }

  let discovery: PollImageSubject[];

  try {
    discovery =
      await findPollDiscoverySubjects(content);
  } catch {
    await assertOwnership();

    console.warn(
      "[AI Polls] Discovery subject lookup unavailable"
    );

    return neutralPollImageSelection();
  }

  await assertOwnership();

  return reconcilePollImageSelection(
    discovery,
    proposed
  );
}
