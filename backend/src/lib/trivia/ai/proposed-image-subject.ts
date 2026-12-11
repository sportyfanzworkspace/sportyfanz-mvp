import type {
  GeneratedTriviaQuestion,
} from "./types";

import {
  selectTriviaImageSubject,
  type RealImageSubjectType,
  type SelectedImageSubject,
} from "./image-subject-service";

const REAL_SUBJECT_TYPES = [
  "PLAYER",
  "COACH",
  "MANAGER",
  "TEAM",
  "STADIUM",
  "COMPETITION",
] as const;

export function validateProposedImageSubject(
  value: unknown
): GeneratedTriviaQuestion["imageSubject"] {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return undefined;
  }

  const subject =
    value as Record<string, unknown>;

  if (
    typeof subject.type !== "string" ||
    typeof subject.name !== "string"
  ) {
    return undefined;
  }

  const name = subject.name.trim();

  if (
    name.length < 4 ||
    name.length > 160 ||
    !/^[\p{L}\p{M}\p{N}\s.'’&()\-]+$/u.test(name)
  ) {
    return undefined;
  }

  if (subject.type === "GENERAL_SPORT") {
    return {
      type: "GENERAL_SPORT",
      name,
    };
  }

  if (
    !REAL_SUBJECT_TYPES.includes(
      subject.type as RealImageSubjectType
    )
  ) {
    return undefined;
  }

  return {
    type: subject.type as RealImageSubjectType,
    name,
  };
}

export function resolveProposedImageSubject(
  question: GeneratedTriviaQuestion
): SelectedImageSubject {
  const subject =
    validateProposedImageSubject(
      question.imageSubject
    );

  if (
    !subject ||
    subject.type === "GENERAL_SPORT"
  ) {
    return selectTriviaImageSubject(
      question,
      []
    );
  }

  return selectTriviaImageSubject(
    question,
    [{
      type: subject.type,
      name: subject.name,
      sport: question.sport,
    }]
  );
}
