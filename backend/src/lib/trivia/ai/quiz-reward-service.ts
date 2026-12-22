import "server-only";

import { getDiscoveryPool } from "@/lib/discovery/sync/database";

export type AIQuizReward = {
  quizId: number;
  maximumReward: number;
  questionCount: number;
};

export async function getAIQuizRewards(
  quizIds: number[]
): Promise<Map<number, AIQuizReward>> {
  const rewards = new Map<number, AIQuizReward>();

  if (quizIds.length === 0) {
    return rewards;
  }

  if (
    quizIds.some(
      (id) =>
        !Number.isSafeInteger(id) ||
        id <= 0 ||
        id > 2147483647
    )
  ) {
    throw new Error("INVALID_TRIVIA_QUIZ_ID");
  }

  const pool = getDiscoveryPool();

  const result = await pool.query<{
    quizId: number;
    settingsSnapshot: string;
    questionCount: number;
  }>(
    `
      SELECT
        p."quizId",
        p."questionCount",
        j."settingsSnapshot"
      FROM "public"."trivia_automation_publications" p
      INNER JOIN "public"."trivia_generation_jobs" j
        ON j."id" = p."jobId"
      WHERE p."format" = 'MULTIPLE'
        AND p."quizId" = ANY($1::integer[])
    `,
    [[...new Set(quizIds)]]
  );

  for (const row of result.rows) {
    const snapshot = JSON.parse(
      row.settingsSnapshot
    );

    const maximumReward =
      snapshot?.multipleQuizTotalReward;

    if (
      !Number.isSafeInteger(maximumReward) ||
      maximumReward < 0 ||
      maximumReward > 100 ||
      !Number.isSafeInteger(row.questionCount) ||
      row.questionCount < 2 ||
      row.questionCount > 20
    ) {
      throw new Error(
        "INVALID_AI_TRIVIA_REWARD_CONFIGURATION"
      );
    }

    rewards.set(row.quizId, {
      quizId: row.quizId,
      maximumReward,
      questionCount: row.questionCount,
    });
  }

  return rewards;
}
