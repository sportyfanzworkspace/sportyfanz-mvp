export const POLL_EDITORIAL_LIMITS = {
  maxQuestionWords: 20,
  maxDescriptionWords: 25,
  minOptions: 2,
  maxOptions: 4,
  maxOptionWords: 8,
} as const;

export type PollEditorialContent = {
  question: string;
  description?: string | null;
  options: string[];
};

export type PollEditorialRejection =
  | "INVALID_QUESTION"
  | "QUESTION_WORD_LIMIT"
  | "DESCRIPTION_WORD_LIMIT"
  | "INVALID_OPTION_COUNT"
  | "INVALID_OPTION"
  | "OPTION_WORD_LIMIT"
  | "DUPLICATE_OPTIONS"
  | "PREDICTION_STYLE_QUESTION"
  | "TRIVIA_STYLE_QUESTION";

export function countPollWords(
  value: string
): number {
  return (
    value.normalize("NFKC").match(
      /[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu
    ) ?? []
  ).length;
}

function normalizeEditorialText(
  value: string
): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

const PREDICTION_PATTERNS = [
  /\bwho\s+(?:do you think\s+)?will\s+win\b/i,
  /\bwhich\s+(?:team|club|player|side|athlete)\s+(?:do you think\s+)?will\s+win\b/i,
  /\bwho\s+will\s+score\s+first\b/i,
  /\bwho\s+will\s+be\s+the\s+first\s+scorer\b/i,
  /\bwhat\s+will\s+(?:the\s+)?(?:final\s+)?score\s+be\b/i,
  /\bwhat\s+will\s+be\s+the\s+(?:final\s+)?score\b/i,
  /\bpredict\s+(?:the\s+)?(?:winner|score|result|outcome)\b/i,
  /\bhow\s+many\s+goals\s+will\b/i,
  /\bwill\s+(?:the\s+)?(?:match|game)\s+end\s+in\s+a\s+draw\b/i,
  /\bwho\s+is\s+going\s+to\s+win\b/i,
  /\bwho\s+will\s+lift\s+the\s+(?:trophy|cup)\b/i,
] as const;

const TRIVIA_PATTERNS = [
  /^who\s+won\s+the\b/i,
  /^who\s+scored\s+the\s+(?:first|winning)\s+goal\b/i,
  /^in\s+which\s+year\b/i,
  /^what\s+year\s+did\b/i,
  /^how\s+many\s+players\s+are\b/i,
  /^what\s+is\s+the\s+official\s+name\b/i,
  /^which\s+country\s+hosted\b/i,
  /^who\s+holds\s+the\s+(?:world\s+)?record\b/i,
] as const;

export function getPollEditorialRejections(
  content: PollEditorialContent
): PollEditorialRejection[] {
  const reasons: PollEditorialRejection[] = [];
  const limits = POLL_EDITORIAL_LIMITS;

  if (
    typeof content.question !== "string" ||
    !normalizeEditorialText(content.question) ||
    !content.question.trim().endsWith("?")
  ) {
    reasons.push("INVALID_QUESTION");
  } else {
    if (
      countPollWords(content.question) >
      limits.maxQuestionWords
    ) {
      reasons.push("QUESTION_WORD_LIMIT");
    }

    const question =
      normalizeEditorialText(content.question);

    if (
      PREDICTION_PATTERNS.some(
        pattern => pattern.test(question)
      )
    ) {
      reasons.push("PREDICTION_STYLE_QUESTION");
    }

    if (
      TRIVIA_PATTERNS.some(
        pattern => pattern.test(question)
      )
    ) {
      reasons.push("TRIVIA_STYLE_QUESTION");
    }
  }

  if (
    typeof content.description === "string" &&
    countPollWords(content.description) >
      limits.maxDescriptionWords
  ) {
    reasons.push("DESCRIPTION_WORD_LIMIT");
  }

  if (
    !Array.isArray(content.options) ||
    content.options.length < limits.minOptions ||
    content.options.length > limits.maxOptions
  ) {
    reasons.push("INVALID_OPTION_COUNT");
  }

  if (Array.isArray(content.options)) {
    const seen = new Set<string>();

    for (const option of content.options) {
      if (
        typeof option !== "string" ||
        !normalizeEditorialText(option)
      ) {
        reasons.push("INVALID_OPTION");
        continue;
      }

      if (
        countPollWords(option) >
        limits.maxOptionWords
      ) {
        reasons.push("OPTION_WORD_LIMIT");
      }

      const normalized =
        normalizeEditorialText(option);

      if (seen.has(normalized)) {
        reasons.push("DUPLICATE_OPTIONS");
      }

      seen.add(normalized);
    }
  }

  return [...new Set(reasons)];
}

export function assertPollEditorialPolicy(
  content: PollEditorialContent
): void {
  const reasons =
    getPollEditorialRejections(content);

  if (reasons.length > 0) {
    throw new Error(
      `POLL_VALIDATION:${reasons.join(",")}`
    );
  }
}
