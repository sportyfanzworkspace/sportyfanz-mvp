import "server-only";

export const POLL_AUTOMATION_SETTINGS_KEY = "GLOBAL";

export const POLL_AUTOMATION_SPORTS = [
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

export const POLL_AUTOMATION_CATEGORIES = [
  "SCHEDULED",
  "BREAKING_NEWS",
  "PRE_MATCH",
  "LIVE_MATCH",
  "POST_MATCH",
] as const;

export const POLL_AUTOMATION_LIMITS = {
  scheduledPollsPerDay: 5,
  breakingPollsPerDay: 2,
  preMatchPollsPerDay: 3,
  liveMatchPollsPerDay: 3,
  postMatchPollsPerDay: 3,
  totalPollsPerDay: 16,
  publicationHours: 24,
  pointsReward: 2,
  maxTextRequestsPerDay: 40,
  maxImageRequestsPerDay: 16,
  maxAttempts: 3,
  maxQuestionLength: 1000,
  maxDescriptionLength: 2000,
  minOptions: 2,
  maxOptions: 5,
  maxOptionLength: 200,
  maxImageBytes: 2 * 1024 * 1024,
  maxProviderResponseBytes: 1024 * 1024,
  textTimeoutMs: 60_000,
  maxOutputTokens: 4096,
  workerLeaseSeconds: 300,
  maxOperationsPerRun: 1,
} as const;

export const POLL_AUTOMATION_DEFAULTS = {
  enabled: false,
  scheduledPollsPerDay: 5,
  breakingPollsPerDay: 2,
  preMatchPollsPerDay: 3,
  liveMatchPollsPerDay: 3,
  postMatchPollsPerDay: 3,
  publicationHours: 24,
  pointsReward: 2,
  generateImages: true,
  footballPriority: true,
  liveMatchPriority: true,
  sports: [...POLL_AUTOMATION_SPORTS],
  timezone: "Africa/Lagos",
  maxTextRequestsPerDay: 40,
  maxImageRequestsPerDay: 16,
  revision: 1,
} as const;

// Minutes after midnight in Africa/Lagos.
export const POLL_SCHEDULE_MINUTES = [
  480,
  720,
  900,
  1020,
  1200,
] as const;

export const POLL_PREPARATION_MINUTES = 30;

export const POLL_IMAGE_CONFIG = {
  width: 1200,
  height: 900,
  displayWidth: 140,
  displayHeight: 105,
  targetBytes: 1024 * 1024,
  maxBytes: 2 * 1024 * 1024,
  format: "webp",
  uploadCategory: "polls",
} as const;

export const POLL_MATCH_PROVIDER_SPORTS = [
  "Football",
  "Basketball",
  "Baseball",
  "Rugby",
  "Volleyball",
] as const;

export function isPollAutomationEnabled(): boolean {
  return process.env.AI_POLLS_ENABLED === "true";
}

export function getPollTextModel(): string {
  return (
    process.env.AI_POLLS_TEXT_MODEL?.trim() ||
    "gemini-3.1-flash-lite"
  );
}

export function getPollGeminiApiKey(): string | null {
  return (
    process.env.AI_POLLS_GEMINI_API_KEY?.trim() ||
    null
  );
}

export function isPollInternalImageEnabled(): boolean {
  return process.env.AI_POLLS_INTERNAL_IMAGES_ENABLED !== "false";
}

export function isPollGenerativeImageEnabled(): boolean {
  return process.env.AI_POLLS_GENERATIVE_IMAGES_ENABLED === "true";
}


export const POLL_GENERATIVE_IMAGE_LIMITS = {
  requestTimeoutMs: 120_000,
  maxResponseBytes: 16 * 1024 * 1024,
  maxRawImageBytes: 10 * 1024 * 1024,
} as const;

export function getPollImageModel(): string | null {
  return (
    process.env.AI_POLLS_IMAGE_MODEL?.trim() ||
    null
  );
}
