import "server-only";

import {
  getHybridImageConfig,
} from "./hybrid-image-config";

import {
  findDiscoveryImageSubject,
} from "./discovery-image-service";

import {
  resolveProposedImageSubject,
} from "./proposed-image-subject";

import type {
  SelectedImageSubject,
} from "./image-subject-service";

import type {
  GeneratedTriviaQuestion,
} from "./types";

function normalize(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function neutralSubject(
  question: GeneratedTriviaQuestion,
  reason: string
): SelectedImageSubject {
  return {
    type: "GENERAL_SPORT",
    name: question.sport,
    sport: question.sport,
    reason,
  };
}

export function reconcileImageSubjects(
  question: GeneratedTriviaQuestion,
  discovery: SelectedImageSubject,
  proposed: SelectedImageSubject
): SelectedImageSubject {
  if (
    question.imageSubject?.type === "GENERAL_SPORT"
  ) {
    return neutralSubject(
      question,
      "EXPLICIT_GENERAL_SPORT_SUBJECT"
    );
  }

  if (
    discovery.reason ===
      "AMBIGUOUS_REAL_IMAGE_SUBJECT"
  ) {
    return neutralSubject(
      question,
      "AMBIGUOUS_DISCOVERY_SUBJECT"
    );
  }

  const discoveryReal =
    discovery.type !== "GENERAL_SPORT";

  const proposedReal =
    proposed.type !== "GENERAL_SPORT";

  if (discoveryReal && proposedReal) {
    if (
      discovery.type !== proposed.type ||
      normalize(discovery.name) !==
        normalize(proposed.name)
    ) {
      return neutralSubject(
        question,
        "CONFLICTING_IMAGE_SUBJECTS"
      );
    }

    return {
      ...discovery,
      reason: "MATCHED_DISCOVERY_AND_PROPOSED_SUBJECT",
    };
  }

  if (discoveryReal) {
    return discovery;
  }

  if (proposedReal) {
    return {
      ...proposed,
      reason: "VALIDATED_PROPOSED_SUBJECT",
    };
  }

  return neutralSubject(
    question,
    "NO_SAFE_REAL_IMAGE_SUBJECT"
  );
}

export async function resolveHybridImageSubject(
  question: GeneratedTriviaQuestion
): Promise<SelectedImageSubject> {
  const config = getHybridImageConfig();

  if (
    config.mode !== "HYBRID" ||
    !config.realImagesEnabled
  ) {
    return neutralSubject(
      question,
      "REAL_IMAGE_RETRIEVAL_DISABLED"
    );
  }

  if (
    question.imageSubject?.type === "GENERAL_SPORT"
  ) {
    return neutralSubject(
      question,
      "EXPLICIT_GENERAL_SPORT_SUBJECT"
    );
  }

  const proposed =
    resolveProposedImageSubject(question);

  let discovery: SelectedImageSubject;

  try {
    discovery =
      await findDiscoveryImageSubject(question);
  } catch {
    // Discovery availability must not prevent
    // Trivia from using a neutral illustration.
    console.warn(
      "[AI Trivia] Discovery image lookup unavailable"
    );

    return neutralSubject(
      question,
      "DISCOVERY_LOOKUP_UNAVAILABLE"
    );
  }

  return reconcileImageSubjects(
    question,
    discovery,
    proposed
  );
}
