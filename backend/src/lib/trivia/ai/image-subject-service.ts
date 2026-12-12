import type {
  GeneratedTriviaQuestion,
} from "./types";

import type {
  TriviaImageSubjectType,
} from "./hybrid-image-config";

export type RealImageSubjectType = Extract<
  TriviaImageSubjectType,
  "PLAYER" | "COACH" | "MANAGER" | "TEAM" | "STADIUM" | "COMPETITION"
>;

export type ImageSubjectCandidate = {
  type: RealImageSubjectType;
  name: string;
  sport: string;
  discoveryId?: number;
};

export type SelectedImageSubject = {
  type: TriviaImageSubjectType;
  name: string;
  sport: string;
  discoveryId?: number;
  reason: string;
};

function normalize(value: string): string {
  return value
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function containsPhrase(
  text: string,
  phrase: string
): boolean {
  const normalizedText = normalize(text);
  const normalizedPhrase = normalize(phrase);

  if (!normalizedPhrase) {
    return false;
  }

  return (
    ` ${normalizedText} `.includes(
      ` ${normalizedPhrase} `
    )
  );
}

function generalSport(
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

export function selectTriviaImageSubject(
  question: GeneratedTriviaQuestion,
  candidates: readonly ImageSubjectCandidate[]
): SelectedImageSubject {
  const options = [
    question.optionA,
    question.optionB,
    question.optionC,
    question.optionD,
  ];

  const matches = new Map<
    string,
    ImageSubjectCandidate
  >();

  for (const candidate of candidates) {
    if (
      !candidate ||
      typeof candidate.name !== "string" ||
      typeof candidate.sport !== "string" ||
      ![
        "PLAYER",
        "COACH",
        "MANAGER",
        "TEAM",
        "STADIUM",
        "COMPETITION",
      ].includes(candidate.type)
    ) {
      continue;
    }

    const name = normalize(candidate.name);

    if (
      name.length < 4 ||
      name.length > 200 ||
      normalize(candidate.sport) !==
        normalize(question.sport)
    ) {
      continue;
    }

    // A real entity must already be named in
    // the visible question, not merely in the
    // answer, explanation or image prompt.
    if (
      !containsPhrase(
        question.question,
        candidate.name
      )
    ) {
      continue;
    }

    // Reject entities matching any answer option.
    // Do not distinguish the correct option.
    const overlapsOption = options.some(
      option =>
        containsPhrase(option, candidate.name) ||
        containsPhrase(candidate.name, option)
    );

    if (overlapsOption) {
      continue;
    }

    const key = [
      candidate.type,
      name,
      candidate.discoveryId ?? "",
    ].join(":");

    matches.set(key, candidate);
  }

  // Ambiguous subjects must use a neutral image.
  if (matches.size !== 1) {
    return generalSport(
      question,
      matches.size > 1
        ? "AMBIGUOUS_REAL_IMAGE_SUBJECT"
        : "NO_SAFE_NAMED_SUBJECT"
    );
  }

  const candidate =
    Array.from(matches.values())[0];

  return {
    type: candidate.type,
    name: candidate.name,
    sport: question.sport,
    discoveryId: candidate.discoveryId,
    reason: "EXPLICIT_QUESTION_SUBJECT",
  };
}
