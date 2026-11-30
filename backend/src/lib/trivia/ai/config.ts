import { TRIVIA_DURATION_LIMITS } from "../duration-validation";

export const AI_TRIVIA_SPORTS = [
  "Football",
  "Basketball",
  "Cricket",
  "Tennis",
  "Rugby",
  "Volleyball",
  "Baseball",
  "Boxing",
  "Athletics",
  "Swimming",
  "Hockey",
  "Table Tennis",
  "Badminton",
  "Golf",
  "Handball",
  "Motorsport",
  "American Football",
] as const;

export const AI_TRIVIA_DIFFICULTIES = [
  "EASY",
  "MEDIUM",
  "HARD",
] as const;

export const AI_TRIVIA_DEFAULTS = {
  singleQuestionsPerDay: 5,
  multipleQuizzesPerDay: 2,
  questionsPerQuiz: 5,

  singleDurationSeconds: 30,
  quizDurationSeconds: 120,

  singleQuestionReward: 3,
  multipleQuizTotalReward: 5,
  publicationHours: 24,

  generateImages: true,
  requireVerifiedFacts: true,

  timezone: "Africa/Lagos",
} as const;

// Proposed conservative application-level ceilings.
// Persistent enforcement will be implemented in the worker.
export const AI_TRIVIA_LIMITS = {
  maxSingleQuestionsPerDay: 20,
  maxMultipleQuizzesPerDay: 5,
  maxQuestionsPerQuiz: 20,
  maxPointsPerCorrectAnswer: 100,

  maxTextRequestsPerDay: 50,
  maxImageRequestsPerDay: 20,

  maxGenerationAttempts: 3,
  maxOutputTokens: 8192,

  textRequestTimeoutMs: 60000,
  imageRequestTimeoutMs: 120000,

  maxImageBytes: 2 * 1024 * 1024,
  maxProviderResponseBytes: 1024 * 1024,

  singleDuration: TRIVIA_DURATION_LIMITS.QUESTION,
  quizDuration: TRIVIA_DURATION_LIMITS.QUIZ,
} as const;

export function isAITriviaEnabled(): boolean {
  return process.env.AI_TRIVIA_ENABLED === "true";
}

export function getAITriviaModels() {
  return {
    text:
      process.env.AI_TRIVIA_TEXT_MODEL?.trim() ||
      process.env.GEMINI_MODEL?.trim() ||
      "gemini-3.8-flash",

    image:
      process.env.AI_TRIVIA_IMAGE_MODEL?.trim() ||
      "gemini-3.1-flash-image",
  };
}
