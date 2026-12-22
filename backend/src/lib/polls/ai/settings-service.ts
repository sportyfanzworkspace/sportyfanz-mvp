import "server-only";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import {
  POLL_AUTOMATION_SETTINGS_KEY,
  POLL_AUTOMATION_SPORTS,
  POLL_AUTOMATION_LIMITS,
  isPollAutomationEnabled,
} from "./config";

import type {
  PollAutomationSettingsSnapshot,
  PollAutomationSport,
} from "./types";

export const POLL_SETTINGS_KEY =
  POLL_AUTOMATION_SETTINGS_KEY;

export const POLL_TIMEZONE = "Africa/Lagos";

export type PollAutomationSettings =
  Omit<PollAutomationSettingsSnapshot, "sports"> & {
    settingsKey: string;
    sports: string;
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
      `INVALID_POLL_SETTING:${field}`
    );
  }
}

function validateSports(
  raw: string
): PollAutomationSport[] {
  let value: unknown;

  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error(
      "INVALID_POLL_SETTING:sports"
    );
  }

  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    value.length > POLL_AUTOMATION_SPORTS.length ||
    !value.every(
      item =>
        typeof item === "string" &&
        POLL_AUTOMATION_SPORTS.includes(
          item as PollAutomationSport
        )
    ) ||
    new Set(value).size !== value.length
  ) {
    throw new Error(
      "INVALID_POLL_SETTING:sports"
    );
  }

  return value as PollAutomationSport[];
}

export function validatePollSettings(
  settings: PollAutomationSettings
) {
  validateInteger(
    settings.scheduledPollsPerDay,
    0,
    POLL_AUTOMATION_LIMITS.scheduledPollsPerDay,
    "scheduledPollsPerDay"
  );

  validateInteger(
    settings.breakingPollsPerDay,
    0,
    POLL_AUTOMATION_LIMITS.breakingPollsPerDay,
    "breakingPollsPerDay"
  );

  validateInteger(
    settings.preMatchPollsPerDay,
    0,
    POLL_AUTOMATION_LIMITS.preMatchPollsPerDay,
    "preMatchPollsPerDay"
  );

  validateInteger(
    settings.liveMatchPollsPerDay,
    0,
    POLL_AUTOMATION_LIMITS.liveMatchPollsPerDay,
    "liveMatchPollsPerDay"
  );

  validateInteger(
    settings.postMatchPollsPerDay,
    0,
    POLL_AUTOMATION_LIMITS.postMatchPollsPerDay,
    "postMatchPollsPerDay"
  );

  const totalDailyPolls =
    settings.scheduledPollsPerDay +
    settings.breakingPollsPerDay +
    settings.preMatchPollsPerDay +
    settings.liveMatchPollsPerDay +
    settings.postMatchPollsPerDay;

  validateInteger(
    totalDailyPolls,
    0,
    POLL_AUTOMATION_LIMITS.totalPollsPerDay,
    "totalDailyPolls"
  );

  validateInteger(
    settings.publicationHours,
    24, 24, "publicationHours"
  );

  validateInteger(
    settings.pointsReward,
    2, 2, "pointsReward"
  );

  validateInteger(
    settings.maxTextRequestsPerDay,
    0,
    POLL_AUTOMATION_LIMITS.maxTextRequestsPerDay,
    "maxTextRequestsPerDay"
  );

  validateInteger(
    settings.maxImageRequestsPerDay,
    0,
    POLL_AUTOMATION_LIMITS.maxImageRequestsPerDay,
    "maxImageRequestsPerDay"
  );

  validateInteger(
    settings.revision,
    1, 2147483647, "revision"
  );

  if (
    settings.settingsKey !== POLL_SETTINGS_KEY ||
    settings.timezone !== POLL_TIMEZONE ||
    typeof settings.enabled !== "boolean" ||
    typeof settings.generateImages !== "boolean" ||
    typeof settings.footballPriority !== "boolean" ||
    typeof settings.liveMatchPriority !== "boolean"
  ) {
    throw new Error(
      "INVALID_POLL_AUTOMATION_SETTINGS"
    );
  }

  return {
    ...settings,
    sports: validateSports(settings.sports),
  };
}

export async function ensurePollSettings():
  Promise<void> {
  await getDiscoveryPool().query(`
    INSERT INTO public.poll_automation_settings (
      "settingsKey",
      "enabled",
      "sports",
      "timezone",
      "updatedAt"
    )
    VALUES ($1, false, $2, $3, NOW())
    ON CONFLICT ("settingsKey") DO NOTHING
  `, [
    POLL_SETTINGS_KEY,
    JSON.stringify(POLL_AUTOMATION_SPORTS),
    POLL_TIMEZONE,
  ]);
}

export async function getPollAutomationSettings() {
  await ensurePollSettings();

  const result =
    await getDiscoveryPool()
      .query<PollAutomationSettings>(`
        SELECT *
        FROM public.poll_automation_settings
        WHERE "settingsKey" = $1
      `, [POLL_SETTINGS_KEY]);

  const settings = result.rows[0];

  if (!settings) {
    throw new Error(
      "POLL_SETTINGS_NOT_FOUND"
    );
  }

  return validatePollSettings(settings);
}

export async function getPollAutomationState() {
  const settings =
    await getPollAutomationSettings();

  const environmentEnabled =
    isPollAutomationEnabled();

  return {
    settings,
    environmentEnabled,
    effectiveEnabled:
      environmentEnabled && settings.enabled,
  };
}

export function getPollSettingsSnapshot(
  settings: ReturnType<typeof validatePollSettings>
): PollAutomationSettingsSnapshot {
  return {
    enabled: settings.enabled,
    scheduledPollsPerDay:
      settings.scheduledPollsPerDay,
    breakingPollsPerDay:
      settings.breakingPollsPerDay,
    preMatchPollsPerDay:
      settings.preMatchPollsPerDay,
    liveMatchPollsPerDay:
      settings.liveMatchPollsPerDay,
    postMatchPollsPerDay:
      settings.postMatchPollsPerDay,
    publicationHours: settings.publicationHours,
    pointsReward: settings.pointsReward,
    generateImages: settings.generateImages,
    footballPriority: settings.footballPriority,
    liveMatchPriority: settings.liveMatchPriority,
    sports: [...settings.sports],
    timezone: settings.timezone,
    maxTextRequestsPerDay:
      settings.maxTextRequestsPerDay,
    maxImageRequestsPerDay:
      settings.maxImageRequestsPerDay,
    revision: settings.revision,
  };
}
