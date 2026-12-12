import "server-only";

import type {
  GeneratedPollContent,
  PollAutomationSport,
} from "./types";

export const POLL_REAL_IMAGE_SUBJECT_TYPES = [
  "PLAYER",
  "MANAGER",
  "COACH",
  "TEAM",
  "STADIUM",
  "COMPETITION",
] as const;

export type PollRealImageSubjectType =
  (typeof POLL_REAL_IMAGE_SUBJECT_TYPES)[number];

export type PollImageSubject = {
  type: PollRealImageSubjectType;
  name: string;
  sport: PollAutomationSport;
};

export function normalizePollImageSubject(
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

export function containsPollImageSubject(
  text: string,
  name: string
): boolean {
  const normalized =
    normalizePollImageSubject(name);

  return (
    normalized.length >= 3 &&
    (" " + normalizePollImageSubject(text) + " ")
      .includes(" " + normalized + " ")
  );
}

export function validatePollImageSubject(
  value: unknown,
  content: GeneratedPollContent
): PollImageSubject | null {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return null;
  }

  const candidate =
    value as Record<string, unknown>;

  if (
    typeof candidate.type !== "string" ||
    !POLL_REAL_IMAGE_SUBJECT_TYPES.includes(
      candidate.type as PollRealImageSubjectType
    ) ||
    typeof candidate.name !== "string"
  ) {
    return null;
  }

  const name = candidate.name.trim();

  if (
    name.length < 3 ||
    name.length > 160 ||
    !/^[\p{L}\p{M}\p{N} .’'&()\-]+$/u.test(name) ||
    !containsPollImageSubject(
      content.question,
      name
    )
  ) {
    return null;
  }

  // Avoid selecting a subject that represents
  // only one of several competing vote options.
  if (
    content.options.some(option =>
      containsPollImageSubject(option, name) ||
      containsPollImageSubject(name, option)
    )
  ) {
    return null;
  }

  return {
    type:
      candidate.type as PollRealImageSubjectType,
    name,
    sport: content.sport,
  };
}

export function selectUniquePollImageSubject(
  candidates: readonly unknown[],
  content: GeneratedPollContent
): PollImageSubject | null {
  const matches =
    new Map<string, PollImageSubject>();

  for (const candidate of candidates) {
    const subject =
      validatePollImageSubject(
        candidate,
        content
      );

    if (!subject) continue;

    const key = [
      subject.type,
      normalizePollImageSubject(subject.name),
    ].join(":");

    matches.set(key, subject);
  }

  if (matches.size !== 1) {
    return null;
  }

  return Array.from(matches.values())[0];
}

export const MAX_POLL_IMAGE_SUBJECTS = 4;

export type PollImageSelection =
  | {
      mode: "GENERAL_SPORT";
      subjects: [];
    }
  | {
      mode: "SINGLE";
      subjects: [PollImageSubject];
    }
  | {
      mode: "COMPARISON";
      subjects: PollImageSubject[];
    };

export function neutralPollImageSelection(): PollImageSelection {
  return {
    mode: "GENERAL_SPORT",
    subjects: [],
  };
}

export function pollImageSubjectKey(
  subject: PollImageSubject
): string {
  return [
    subject.type,
    normalizePollImageSubject(subject.name),
  ].join(":");
}

function readComparisonSubject(
  value: unknown,
  content: GeneratedPollContent
): PollImageSubject | null {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return null;
  }

  const candidate =
    value as Record<string, unknown>;

  if (
    typeof candidate.type !== "string" ||
    !POLL_REAL_IMAGE_SUBJECT_TYPES.includes(
      candidate.type as PollRealImageSubjectType
    ) ||
    typeof candidate.name !== "string"
  ) {
    return null;
  }

  const name = candidate.name.trim();

  if (
    name.length < 3 ||
    name.length > 160 ||
    !/^[\p{L}\p{M}\p{N} .’'&()\-]+$/u.test(name)
  ) {
    return null;
  }

  const appearsInQuestion =
    containsPollImageSubject(
      content.question,
      name
    );

  const appearsInOptions =
    content.options.some(option =>
      containsPollImageSubject(option, name)
    );

  if (!appearsInQuestion && !appearsInOptions) {
    return null;
  }

  return {
    type:
      candidate.type as PollRealImageSubjectType,
    name,
    sport: content.sport,
  };
}

export function validatePollImageSelection(
  value: unknown,
  content: GeneratedPollContent
): PollImageSelection {
  const neutral = neutralPollImageSelection();

  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return neutral;
  }

  const candidate =
    value as Record<string, unknown>;

  if (candidate.mode === "GENERAL_SPORT") {
    return neutral;
  }

  if (!Array.isArray(candidate.subjects)) {
    return neutral;
  }

  if (candidate.mode === "SINGLE") {
    if (candidate.subjects.length !== 1) {
      return neutral;
    }

    const subject = validatePollImageSubject(
      candidate.subjects[0],
      content
    );

    return subject
      ? {
          mode: "SINGLE",
          subjects: [subject],
        }
      : neutral;
  }

  if (
    candidate.mode !== "COMPARISON" ||
    candidate.subjects.length < 2 ||
    candidate.subjects.length >
      MAX_POLL_IMAGE_SUBJECTS
  ) {
    return neutral;
  }

  const subjects: PollImageSubject[] = [];

  for (const raw of candidate.subjects) {
    const subject =
      readComparisonSubject(raw, content);

    if (!subject) {
      return neutral;
    }

    subjects.push(subject);
  }

  const names = subjects.map(subject =>
    normalizePollImageSubject(subject.name)
  );

  // Reject duplicate names and overlapping
  // aliases that could represent one entity.
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) {
      if (
        containsPollImageSubject(names[i], names[j]) ||
        containsPollImageSubject(names[j], names[i])
      ) {
        return neutral;
      }
    }
  }

  // Comparison panels should represent
  // equivalent categories of competitors.
  const categories = new Set(
    subjects.map(subject =>
      subject.type === "MANAGER" ||
      subject.type === "COACH"
        ? "COACHING"
        : subject.type
    )
  );

  if (categories.size !== 1) {
    return neutral;
  }

  const coveredOptions = content.options.map(
    option => subjects.some(subject =>
      containsPollImageSubject(
        option,
        subject.name
      )
    )
  );

  const hasNamedOptions =
    coveredOptions.some(Boolean);

  if (hasNamedOptions) {
    // Every selected competitor must appear
    // in the voting options.
    if (
      !subjects.every(subject =>
        content.options.some(option =>
          containsPollImageSubject(
            option,
            subject.name
          )
        )
      )
    ) {
      return neutral;
    }

    // Reject uncovered competitor options.
    // Generic non-competitor options are allowed.
    const neutralOptions = new Set([
      "both",
      "neither",
      "all",
      "none",
      "other",
      "draw",
      "tie",
      "not sure",
      "undecided",
      "no preference",
      "equally good",
      "both equally",
      "all of the above",
      "none of the above",
    ]);

    for (
      let index = 0;
      index < content.options.length;
      index++
    ) {
      if (
        !coveredOptions[index] &&
        !neutralOptions.has(
          normalizePollImageSubject(
            content.options[index]
          )
        )
      ) {
        return neutral;
      }
    }
  } else {
    // When options express opinions rather
    // than names, every subject must appear
    // explicitly in the question.
    if (
      !subjects.every(subject =>
        containsPollImageSubject(
          content.question,
          subject.name
        )
      )
    ) {
      return neutral;
    }
  }

  return {
    mode: "COMPARISON",
    subjects,
  };
}
