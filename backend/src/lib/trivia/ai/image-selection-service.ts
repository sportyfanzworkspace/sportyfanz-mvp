import type {
  GeneratedTriviaQuestion,
} from "./types";

import {
  selectTriviaImageSubject,
  type RealImageSubjectType,
  type SelectedImageSubject,
} from "./image-subject-service";

export type TriviaNamedImageSubject = {
  type: RealImageSubjectType;
  name: string;
};

export type TriviaImageSelection =
  | {
      mode: "GENERAL_SPORT";
      subjects: [];
    }
  | {
      mode: "SINGLE";
      subjects: [TriviaNamedImageSubject];
    }
  | {
      mode: "COMPARISON";
      subjects: TriviaNamedImageSubject[];
    };

const REAL_TYPES = new Set<string>([
  "PLAYER",
  "COACH",
  "MANAGER",
  "TEAM",
  "STADIUM",
  "COMPETITION",
]);

export function neutralTriviaImageSelection():
  TriviaImageSelection {
  return {
    mode: "GENERAL_SPORT",
    subjects: [],
  };
}

export function normalizeTriviaSubject(
  value: string
): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function triviaImageSubjectKey(
  subject: TriviaNamedImageSubject
): string {
  const type =
    subject.type === "COACH" ||
    subject.type === "MANAGER"
      ? "COACH_MANAGER"
      : subject.type;

  return [
    type,
    normalizeTriviaSubject(subject.name),
  ].join(":");
}

export function validateTriviaImageSelection(
  value: unknown,
  question: GeneratedTriviaQuestion
): TriviaImageSelection {
  const neutral = neutralTriviaImageSelection;

  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return neutral();
  }

  const input = value as Record<string, unknown>;

  if (input.mode === "GENERAL_SPORT") {
    return neutral();
  }

  if (
    !Array.isArray(input.subjects) ||
    input.subjects.length < 1 ||
    input.subjects.length > 4 ||
    (
      input.mode !== "SINGLE" &&
      input.mode !== "COMPARISON"
    ) ||
    (
      input.mode === "SINGLE" &&
      input.subjects.length !== 1
    ) ||
    (
      input.mode === "COMPARISON" &&
      input.subjects.length < 2
    )
  ) {
    return neutral();
  }

  const subjects: TriviaNamedImageSubject[] = [];
  const names = new Set<string>();

  for (const raw of input.subjects) {
    if (
      !raw ||
      typeof raw !== "object" ||
      Array.isArray(raw) ||
      typeof raw.type !== "string" ||
      !REAL_TYPES.has(raw.type) ||
      typeof raw.name !== "string"
    ) {
      return neutral();
    }

    const name = raw.name.trim();

    if (
      name.length < 4 ||
      name.length > 160 ||
      !/^[\p{L}\p{M}\p{N}\s.'’&()\-]+$/u.test(name)
    ) {
      return neutral();
    }

    const subject: TriviaNamedImageSubject = {
      type: raw.type as RealImageSubjectType,
      name,
    };

    // Reuse the existing question-only and
    // answer-option protection policy.
    const selected = selectTriviaImageSubject(
      question,
      [{
        ...subject,
        sport: question.sport,
      }]
    );

    if (selected.type === "GENERAL_SPORT") {
      return neutral();
    }

    const normalized = normalizeTriviaSubject(name);

    if (
      !normalized ||
      names.has(normalized) ||
      [...names].some(existing =>
        ` ${existing} `.includes(` ${normalized} `) ||
        ` ${normalized} `.includes(` ${existing} `)
      )
    ) {
      return neutral();
    }

    names.add(normalized);
    subjects.push(subject);
  }

  if (input.mode === "SINGLE") {
    return {
      mode: "SINGLE",
      subjects: [subjects[0]],
    };
  }

  // Mixed subject categories can be ambiguous.
  // Coaches and managers are compatible.
  const categories = new Set(
    subjects.map(subject =>
      subject.type === "COACH" ||
      subject.type === "MANAGER"
        ? "COACH_MANAGER"
        : subject.type
    )
  );

  if (categories.size !== 1) {
    return neutral();
  }

  return {
    mode: "COMPARISON",
    subjects,
  };
}

export function toSelectedTriviaSubject(
  subject: TriviaNamedImageSubject,
  question: GeneratedTriviaQuestion
): SelectedImageSubject {
  return {
    ...subject,
    sport: question.sport,
    reason: "VALIDATED_QUESTION_IMAGE_SUBJECT",
  };
}
