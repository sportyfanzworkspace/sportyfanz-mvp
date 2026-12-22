import "server-only";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import {
  AI_TRIVIA_SPORTS,
  AI_TRIVIA_DIFFICULTIES,
  AI_TRIVIA_LIMITS,
} from "./config";

export const TRIVIA_SETTINGS_KEY = "GLOBAL";
export const TRIVIA_TIMEZONE = "Africa/Lagos";

export type TriviaAutomationSettings = {
  settingsKey: string;
  enabled: boolean;
  singleQuestionsPerDay: number;
  multipleQuizzesPerDay: number;
  questionsPerQuiz: number;
  singleDurationSeconds: number;
  quizDurationSeconds: number;
  singleQuestionReward: number;
  multipleQuizTotalReward: number;
  publicationHours: number;
  generateImages: boolean;
  sports: string;
  difficulties: string;
  timezone: string;
  maxTextRequestsPerDay: number;
  maxImageRequestsPerDay: number;
  revision: number;
};

function validateInteger(
  value: number,
  minimum: number,
  maximum: number,
  field: string
): void {
  if (
    !Number.isSafeInteger(value) ||
    value < minimum ||
    value > maximum
  ) {
    throw new Error(
      `INVALID_TRIVIA_SETTING:${field}`
    );
  }
}

function validateSelection<T extends string>(
  raw: string,
  allowed: readonly T[],
  field: string
): T[] {
  const value: unknown = JSON.parse(raw);

  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > allowed.length ||
    !value.every(
      item =>
        typeof item === "string" &&
        allowed.includes(item as T)
    ) ||
    new Set(value).size !== value.length
  ) {
    throw new Error(
      `INVALID_TRIVIA_SETTING:${field}`
    );
  }

  return value as T[];
}

export function validateTriviaSettings(
  settings: TriviaAutomationSettings
) {
  validateInteger(
    settings.singleQuestionsPerDay,
    0, 20, "singleQuestionsPerDay"
  );

  validateInteger(
    settings.multipleQuizzesPerDay,
    0, 5, "multipleQuizzesPerDay"
  );

  validateInteger(
    settings.questionsPerQuiz,
    2, 20, "questionsPerQuiz"
  );

  validateInteger(
    settings.singleDurationSeconds,
    10, 600, "singleDurationSeconds"
  );

  validateInteger(
    settings.quizDurationSeconds,
    30, 3600, "quizDurationSeconds"
  );

  validateInteger(
    settings.singleQuestionReward,
    0, 100, "singleQuestionReward"
  );

  validateInteger(
    settings.multipleQuizTotalReward,
    0, 100, "multipleQuizTotalReward"
  );

  validateInteger(
    settings.publicationHours,
    1, 168, "publicationHours"
  );

  validateInteger(
    settings.maxTextRequestsPerDay,
    0,
    AI_TRIVIA_LIMITS.maxTextRequestsPerDay,
    "maxTextRequestsPerDay"
  );

  validateInteger(
    settings.maxImageRequestsPerDay,
    0,
    AI_TRIVIA_LIMITS.maxImageRequestsPerDay,
    "maxImageRequestsPerDay"
  );

  validateInteger(
    settings.revision,
    1, 2147483647, "revision"
  );

  if (
    settings.settingsKey !== TRIVIA_SETTINGS_KEY ||
    settings.timezone !== TRIVIA_TIMEZONE ||
    typeof settings.enabled !== "boolean" ||
    typeof settings.generateImages !== "boolean"
  ) {
    throw new Error(
      "INVALID_TRIVIA_AUTOMATION_SETTINGS"
    );
  }

  const sports = validateSelection(
    settings.sports,
    AI_TRIVIA_SPORTS,
    "sports"
  );

  const difficulties = validateSelection(
    settings.difficulties,
    AI_TRIVIA_DIFFICULTIES,
    "difficulties"
  );

  return {
    ...settings,
    sports,
    difficulties,
  };
}

export async function ensureTriviaSettings():
  Promise<void> {
  await getDiscoveryPool().query(`
    INSERT INTO public.trivia_automation_settings (
      "settingsKey",
      "enabled",
      "sports",
      "difficulties",
      "timezone",
      "updatedAt"
    )
    VALUES ($1, false, $2, $3, $4, NOW())
    ON CONFLICT ("settingsKey") DO NOTHING
  `, [
    TRIVIA_SETTINGS_KEY,
    JSON.stringify(AI_TRIVIA_SPORTS),
    JSON.stringify(AI_TRIVIA_DIFFICULTIES),
    TRIVIA_TIMEZONE,
  ]);
}

export async function getTriviaAutomationSettings() {
  await ensureTriviaSettings();

  const result =
    await getDiscoveryPool()
      .query<TriviaAutomationSettings>(`
        SELECT *
        FROM public.trivia_automation_settings
        WHERE "settingsKey" = $1
      `, [TRIVIA_SETTINGS_KEY]);

  const settings = result.rows[0];

  if (!settings) {
    throw new Error(
      "TRIVIA_SETTINGS_NOT_FOUND"
    );
  }

  return validateTriviaSettings(settings);
}
