import { createHash } from "node:crypto";

import {
  normalizeTriviaText,
} from "./question-validator";

import type {
  GeneratedTriviaQuestion,
} from "./types";

export type HistoricalTriviaQuestion = {
  id?: number;
  question: string;
  optionA?: string;
  optionB?: string;
  optionC?: string;
  optionD?: string;
  correctOption?: string;
};

export type TriviaDuplicateResult = {
  duplicate: boolean;
  reason:
    | "EXACT_MATCH"
    | "HIGH_SIMILARITY"
    | "QUESTION_AND_ANSWER_MATCH"
    | "UNIQUE";
  similarity: number;
  matchedQuestionId: number | null;
};

const STOP_WORDS = new Set([
  "a", "an", "the", "is", "was", "were",
  "are", "of", "in", "on", "at", "to",
  "for", "by", "and", "with", "which",
  "what", "who", "when", "where",
  "did", "does", "do", "has", "have",
  "had", "that", "this",
]);

export function createTriviaFingerprint(
  question: string
): string {
  return createHash("sha256")
    .update(normalizeTriviaText(question))
    .digest("hex");
}

function tokens(value: string): Set<string> {
  return new Set(
    normalizeTriviaText(value)
      .split(" ")
      .filter(
        (token) =>
          token.length > 0 &&
          !STOP_WORDS.has(token)
      )
  );
}

function tokenSimilarity(
  first: string,
  second: string
): number {
  const left = tokens(first);
  const right = tokens(second);

  if (!left.size || !right.size) {
    return 0;
  }

  let intersection = 0;

  for (const token of left) {
    if (right.has(token)) {
      intersection++;
    }
  }

  const union =
    left.size + right.size - intersection;

  return intersection / union;
}

function trigrams(value: string): Set<string> {
  const normalized =
    normalizeTriviaText(value);

  const result = new Set<string>();

  for (
    let index = 0;
    index <= normalized.length - 3;
    index++
  ) {
    result.add(
      normalized.slice(index, index + 3)
    );
  }

  return result;
}

function characterSimilarity(
  first: string,
  second: string
): number {
  const left = trigrams(first);
  const right = trigrams(second);

  if (!left.size || !right.size) {
    return 0;
  }

  let intersection = 0;

  for (const value of left) {
    if (right.has(value)) {
      intersection++;
    }
  }

  return (
    (2 * intersection) /
    (left.size + right.size)
  );
}

function correctAnswer(
  question: HistoricalTriviaQuestion
): string {
  const answers: Record<string, string | undefined> = {
    A: question.optionA,
    B: question.optionB,
    C: question.optionC,
    D: question.optionD,
  };

  return normalizeTriviaText(
    answers[question.correctOption ?? ""] ?? ""
  );
}

export function compareTriviaQuestions(
  candidate: GeneratedTriviaQuestion,
  historical: HistoricalTriviaQuestion
): TriviaDuplicateResult {
  const matchedQuestionId =
    historical.id ?? null;

  if (
    createTriviaFingerprint(candidate.question) ===
    createTriviaFingerprint(historical.question)
  ) {
    return {
      duplicate: true,
      reason: "EXACT_MATCH",
      similarity: 1,
      matchedQuestionId,
    };
  }

  const tokenScore = tokenSimilarity(
    candidate.question,
    historical.question
  );

  const characterScore = characterSimilarity(
    candidate.question,
    historical.question
  );

  const similarity = Math.max(
    tokenScore,
    characterScore
  );

  if (
    tokenScore >= 0.85 ||
    characterScore >= 0.90
  ) {
    return {
      duplicate: true,
      reason: "HIGH_SIMILARITY",
      similarity,
      matchedQuestionId,
    };
  }

  const candidateAnswer =
    correctAnswer(candidate);

  const historicalAnswer =
    correctAnswer(historical);

  if (
    candidateAnswer &&
    candidateAnswer === historicalAnswer &&
    (
      tokenScore >= 0.65 ||
      characterScore >= 0.78
    )
  ) {
    return {
      duplicate: true,
      reason: "QUESTION_AND_ANSWER_MATCH",
      similarity,
      matchedQuestionId,
    };
  }

  return {
    duplicate: false,
    reason: "UNIQUE",
    similarity,
    matchedQuestionId: null,
  };
}

export function findTriviaDuplicate(
  candidate: GeneratedTriviaQuestion,
  historical: HistoricalTriviaQuestion[]
): TriviaDuplicateResult {
  for (const previous of historical) {
    const result = compareTriviaQuestions(
      candidate,
      previous
    );

    if (result.duplicate) {
      return result;
    }
  }

  return {
    duplicate: false,
    reason: "UNIQUE",
    similarity: 0,
    matchedQuestionId: null,
  };
}

export function assertUniqueTriviaBatch(
  questions: GeneratedTriviaQuestion[],
  historical: HistoricalTriviaQuestion[]
): void {
  const accepted: HistoricalTriviaQuestion[] = [
    ...historical,
  ];

  for (const question of questions) {
    const result = findTriviaDuplicate(
      question,
      accepted
    );

    if (result.duplicate) {
      throw new Error(
        `TRIVIA_DUPLICATE:${result.reason}`
      );
    }

    accepted.push(question);
  }
}
