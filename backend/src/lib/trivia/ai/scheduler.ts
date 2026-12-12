import "server-only";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import {
  isAITriviaEnabled,
} from "./config";

import {
  ensureTriviaSettings,
  validateTriviaSettings,
  TRIVIA_SETTINGS_KEY,
  TRIVIA_TIMEZONE,
  type TriviaAutomationSettings,
} from "./settings-service";

import type {
  AITriviaFormat,
} from "./types";

type ScheduleSlot = {
  format: AITriviaFormat;
  slot: number;
  minuteOfDay: number;
};

const DEFAULT_SINGLE_SLOTS = [
  420, 660, 840, 1080, 1260,
];

const DEFAULT_QUIZ_SLOTS = [
  540, 960,
];

const GENERATION_LEAD_MINUTES = 60;

function distributeSlots(
  count: number,
  defaults: number[]
): number[] {
  if (count === 0) return [];

  if (count === defaults.length) {
    return [...defaults];
  }

  if (count === 1) {
    return [defaults[0]];
  }

  const start = 420;
  const end = 1260;

  return Array.from(
    { length: count },
    (_, index) =>
      Math.round(
        start +
        (end - start) *
        index / (count - 1)
      )
  );
}

export function buildTriviaDailySlots(
  singleCount: number,
  quizCount: number
): ScheduleSlot[] {
  if (
    !Number.isSafeInteger(singleCount) ||
    singleCount < 0 ||
    singleCount > 20 ||
    !Number.isSafeInteger(quizCount) ||
    quizCount < 0 ||
    quizCount > 5
  ) {
    throw new Error(
      "INVALID_TRIVIA_SCHEDULE_COUNTS"
    );
  }

  const singles: ScheduleSlot[] =
    distributeSlots(
      singleCount,
      DEFAULT_SINGLE_SLOTS
    ).map((minuteOfDay, slot) => ({
      format: "SINGLE",
      slot,
      minuteOfDay,
    }));

  const quizzes: ScheduleSlot[] =
    distributeSlots(
      quizCount,
      DEFAULT_QUIZ_SLOTS
    ).map((minuteOfDay, slot) => ({
      format: "MULTIPLE",
      slot,
      minuteOfDay,
    }));

  return [...singles, ...quizzes].sort(
    (a, b) =>
      a.minuteOfDay - b.minuteOfDay
  );
}

export async function scheduleTriviaJobs() {
  if (!isAITriviaEnabled()) {
    return {
      enabled: false,
      created: 0,
      skipped: 0,
    };
  }

  await ensureTriviaSettings();

  const client =
    await getDiscoveryPool().connect();

  try {
    await client.query("BEGIN");

    const result =
      await client.query<TriviaAutomationSettings>(`
        SELECT *
        FROM public.trivia_automation_settings
        WHERE "settingsKey" = $1
        FOR UPDATE
      `, [TRIVIA_SETTINGS_KEY]);

    const row = result.rows[0];

    if (!row?.enabled) {
      await client.query("COMMIT");

      return {
        enabled: false,
        created: 0,
        skipped: 0,
      };
    }

    const settings =
      validateTriviaSettings(row);

    const clock =
      await client.query<{
        scheduleDate: string;
      }>(`
        SELECT to_char(
          clock_timestamp() AT TIME ZONE $1,
          'YYYY-MM-DD'
        ) AS "scheduleDate"
      `, [TRIVIA_TIMEZONE]);

    const scheduleDate =
      clock.rows[0].scheduleDate;

    const slots = buildTriviaDailySlots(
      settings.singleQuestionsPerDay,
      settings.multipleQuizzesPerDay
    );

    const snapshot = JSON.stringify({
      revision: settings.revision,
      sports: settings.sports,
      difficulties: settings.difficulties,
      singleDurationSeconds:
        settings.singleDurationSeconds,
      quizDurationSeconds:
        settings.quizDurationSeconds,
      singleQuestionReward:
        settings.singleQuestionReward,
      multipleQuizTotalReward:
        settings.multipleQuizTotalReward,
      publicationHours:
        settings.publicationHours,
      generateImages:
        settings.generateImages,
      timezone: settings.timezone,
    });

    let created = 0;
    let skipped = 0;

    for (const slot of slots) {
      const jobKey = [
        "AI_TRIVIA",
        scheduleDate,
        slot.format,
        slot.slot,
      ].join(":");

      const questionCount =
        slot.format === "SINGLE"
          ? 1
          : settings.questionsPerQuiz;

      const inserted =
        await client.query(`
          WITH schedule AS (
            SELECT (
              $1::text::date::timestamp +
              $2::integer * INTERVAL '1 minute'
            ) AT TIME ZONE $3 AS "startsAt"
          )
          INSERT INTO public.trivia_generation_jobs (
            "jobKey",
            "format",
            "questionCount",
            "scheduleDate",
            "scheduleSlot",
            "settingsRevision",
            "settingsSnapshot",
            "scheduledAt",
            "startsAt",
            "endsAt",
            "updatedAt"
          )
          SELECT
            $4,
            $5,
            $6,
            $1::text,
            $7,
            $8,
            $9,
            GREATEST(
              clock_timestamp(),
              schedule."startsAt" -
              $10::integer * INTERVAL '1 minute'
            ),
            schedule."startsAt",
            schedule."startsAt" +
              $11::integer * INTERVAL '1 hour',
            NOW()
          FROM schedule
          WHERE schedule."startsAt" >
            clock_timestamp()
          ON CONFLICT (
            "scheduleDate",
            "format",
            "scheduleSlot"
          ) DO NOTHING
        `, [
          scheduleDate,
          slot.minuteOfDay,
          TRIVIA_TIMEZONE,
          jobKey,
          slot.format,
          questionCount,
          slot.slot,
          settings.revision,
          snapshot,
          GENERATION_LEAD_MINUTES,
          settings.publicationHours,
        ]);

      if (inserted.rowCount === 1) {
        created++;
      } else {
        skipped++;
      }
    }

    await client.query("COMMIT");

    return {
      enabled: true,
      scheduleDate,
      created,
      skipped,
    };

  } catch (error) {
    await client.query("ROLLBACK")
      .catch(() => {});

    throw error;

  } finally {
    client.release();
  }
}
