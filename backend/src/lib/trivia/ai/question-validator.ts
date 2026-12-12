import {
  AI_TRIVIA_SPORTS,
  AI_TRIVIA_DIFFICULTIES,
  AI_TRIVIA_LIMITS,
} from "./config";

import type {
  AITriviaSport,
  AITriviaDifficulty,
  AITriviaOption,
  GeneratedTriviaQuestion,
  GeneratedTriviaContent,
  TriviaGenerationRequest,
} from "./types";

import {
  validateProposedImageSubject,
} from "./proposed-image-subject";

import {
  validateTriviaImageSelection,
} from "./image-selection-service";

const OPTIONS = ["A", "B", "C", "D"] as const;

export class TriviaContentError extends Error {
  constructor(public readonly reason: string) {
    super(reason);
    this.name = "TriviaContentError";
  }
}

function fail(reason: string): never {
  throw new TriviaContentError(reason);
}

function record(
  value: unknown
): Record<string, unknown> {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return fail("INVALID_OBJECT");
  }

  return value as Record<string, unknown>;
}

function requiredText(
  value: unknown,
  min: number,
  max: number,
  field: string
): string {
  if (typeof value !== "string") {
    return fail(`INVALID_${field}`);
  }

  const result = value.trim();

  if (
    result.length < min ||
    result.length > max ||
    /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(result) ||
    /<[^>]+>/.test(result)
  ) {
    return fail(`INVALID_${field}`);
  }

  return result;
}

export function normalizeTriviaText(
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

export function validateGenerationRequest(
  input: TriviaGenerationRequest
): void {
  if (
    !input ||
    (input.format !== "SINGLE" &&
      input.format !== "MULTIPLE")
  ) {
    fail("INVALID_FORMAT");
  }

  if (
    !Number.isSafeInteger(input.questionCount) ||
    (input.format === "SINGLE" &&
      input.questionCount !== 1) ||
    (input.format === "MULTIPLE" &&
      (
        input.questionCount < 2 ||
        input.questionCount >
          AI_TRIVIA_LIMITS.maxQuestionsPerQuiz
      ))
  ) {
    fail("INVALID_QUESTION_COUNT");
  }

  if (
    !Array.isArray(input.sports) ||
    input.sports.length === 0 ||
    input.sports.length > AI_TRIVIA_SPORTS.length ||
    input.sports.some(
      (sport) => !AI_TRIVIA_SPORTS.includes(sport)
    )
  ) {
    fail("INVALID_SPORTS");
  }

  if (
    !Array.isArray(input.difficulties) ||
    input.difficulties.length === 0 ||
    input.difficulties.length >
      AI_TRIVIA_DIFFICULTIES.length ||
    input.difficulties.some(
      (difficulty) =>
        !AI_TRIVIA_DIFFICULTIES.includes(difficulty)
    )
  ) {
    fail("INVALID_DIFFICULTIES");
  }

  if (
    input.excludedQuestions !== undefined &&
    (
      !Array.isArray(input.excludedQuestions) ||
      input.excludedQuestions.length > 100 ||
      input.excludedQuestions.some(
        (question) =>
          typeof question !== "string" ||
          question.length > 1000
      )
    )
  ) {
    fail("INVALID_EXCLUDED_QUESTIONS");
  }
}

function validateSourceUrls(
  value: unknown
): string[] {
  if (
    !Array.isArray(value) ||
    value.length < 1 ||
    value.length > 5
  ) {
    return fail("INVALID_SOURCE_URLS");
  }

  const urls: string[] = [];

  for (const item of value) {
    if (
      typeof item !== "string" ||
      item.length > 2000
    ) {
      return fail("INVALID_SOURCE_URL");
    }

    let url: URL;

    try {
      url = new URL(item);
    } catch {
      return fail("INVALID_SOURCE_URL");
    }

    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      !url.hostname.includes(".") ||
      url.hostname === "localhost"
    ) {
      return fail("INVALID_SOURCE_URL");
    }

    url.hash = "";
    urls.push(url.toString());
  }

  // These URLs remain untrusted.
  // No network requests are made by this validator.
  return [...new Set(urls)];
}

function validateQuestion(
  value: unknown,
  request: TriviaGenerationRequest
): GeneratedTriviaQuestion {
  const item = record(value);

  const sport = item.sport as AITriviaSport;

  const difficulty =
    item.difficulty as AITriviaDifficulty;

  if (!request.sports.includes(sport)) {
    return fail("UNEXPECTED_SPORT");
  }

  if (!request.difficulties.includes(difficulty)) {
    return fail("UNEXPECTED_DIFFICULTY");
  }

  const question = requiredText(
    item.question,
    5,
    1000,
    "QUESTION"
  );

  const optionA = requiredText(
    item.optionA, 1, 300, "OPTION_A"
  );

  const optionB = requiredText(
    item.optionB, 1, 300, "OPTION_B"
  );

  const optionC = requiredText(
    item.optionC, 1, 300, "OPTION_C"
  );

  const optionD = requiredText(
    item.optionD, 1, 300, "OPTION_D"
  );

  const normalizedOptions = [
    optionA,
    optionB,
    optionC,
    optionD,
  ].map(normalizeTriviaText);

  if (
    normalizedOptions.some((option) => !option) ||
    new Set(normalizedOptions).size !== 4
  ) {
    return fail("DUPLICATE_OR_EMPTY_OPTIONS");
  }

  if (
    normalizedOptions.some(
      (option) =>
        /^(all|none|both) of (the )?above$/.test(option)
    )
  ) {
    return fail("AMBIGUOUS_OPTIONS");
  }

  const correctOption =
    item.correctOption as AITriviaOption;

  if (!OPTIONS.includes(correctOption)) {
    return fail("INVALID_CORRECT_OPTION");
  }

  const validated: GeneratedTriviaQuestion = {
    sport,
    difficulty,

    topic: requiredText(
      item.topic, 3, 150, "TOPIC"
    ),

    question,
    optionA,
    optionB,
    optionC,
    optionD,
    correctOption,

    explanation: requiredText(
      item.explanation,
      10,
      2000,
      "EXPLANATION"
    ),

    sourceUrls: validateSourceUrls(
      item.sourceUrls
    ),

    imagePrompt: requiredText(
      item.imagePrompt,
      10,
      1500,
      "IMAGE_PROMPT"
    ),

    imageSubject: validateProposedImageSubject(
      item.imageSubject
    ),
  };

  // Existing jobs may not contain imageSelection.
  // Preserve their legacy image subject behaviour.
  if (
    Object.prototype.hasOwnProperty.call(
      item,
      "imageSelection"
    )
  ) {
    const selection =
      validateTriviaImageSelection(
        item.imageSelection,
        validated
      );

    validated.imageSelection = selection;

    // Keep the legacy field consistent with
    // the validated modern selection.
    validated.imageSubject =
      selection.mode === "SINGLE"
        ? { ...selection.subjects[0] }
        : {
            type: "GENERAL_SPORT",
            name: validated.sport,
          };
  }

  return validated;
}

export function validateGeneratedTrivia(
  value: unknown,
  request: TriviaGenerationRequest
): GeneratedTriviaContent {
  validateGenerationRequest(request);

  const item = record(value);

  if (item.format !== request.format) {
    return fail("UNEXPECTED_FORMAT");
  }

  if (
    !Array.isArray(item.questions) ||
    item.questions.length !== request.questionCount
  ) {
    return fail("UNEXPECTED_QUESTION_COUNT");
  }

  const questions = item.questions.map(
    (question) =>
      validateQuestion(question, request)
  );

  const seen = new Set(
    (request.excludedQuestions ?? [])
      .map(normalizeTriviaText)
  );

  for (const question of questions) {
    const normalized = normalizeTriviaText(
      question.question
    );

    if (!normalized || seen.has(normalized)) {
      return fail("DUPLICATE_QUESTION");
    }

    seen.add(normalized);
  }

  const coverImagePrompt =
    request.format === "MULTIPLE"
      ? requiredText(
          item.coverImagePrompt,
          10,
          1500,
          "COVER_IMAGE_PROMPT"
        )
      : null;

  return {
    format: request.format,

    title: requiredText(
      item.title, 5, 150, "TITLE"
    ),

    description: requiredText(
      item.description, 5, 2000, "DESCRIPTION"
    ),

    coverImagePrompt,
    questions,
  };
}
