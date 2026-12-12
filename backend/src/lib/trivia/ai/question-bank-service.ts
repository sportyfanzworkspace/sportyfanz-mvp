import "server-only";

import type { PoolClient } from "pg";

export async function registerVerifiedTriviaBankQuestion(
  client: PoolClient,
  questionId: number
): Promise<void> {
  if (
    !Number.isSafeInteger(questionId) ||
    questionId <= 0
  ) {
    throw new Error("INVALID_TRIVIA_BANK_QUESTION_ID");
  }

  const result = await client.query<{ id: number }>(`
    INSERT INTO public.trivia_question_bank (
      "questionId",
      "fingerprint",
      "sport",
      "difficulty",
      "topic",
      "isActive",
      "verifiedAt",
      "reusableUntil",
      "updatedAt"
    )
    SELECT
      q."id",
      v."fingerprint",
      v."sport",
      v."difficulty",
      v."topic",
      true,
      v."verifiedAt",
      q."endsAt",
      clock_timestamp()
    FROM public.trivia_questions q
    INNER JOIN public.trivia_question_verifications v
      ON v."questionId" = q."id"
    WHERE q."id" = $1
      AND v."verified" = true
      AND v."verifiedAt" IS NOT NULL
      AND q."status" = 'ACTIVE'
      AND q."endsAt" IS NOT NULL
      AND q."endsAt" > v."verifiedAt"
      AND q."endsAt" > clock_timestamp()
      AND q."correctOption" IN ('A', 'B', 'C', 'D')
    ON CONFLICT ("questionId") DO NOTHING
    RETURNING "id"
  `, [questionId]);

  if (result.rows.length === 1) {
    return;
  }

  const existing = await client.query<{ id: number }>(`
    SELECT "id"
    FROM public.trivia_question_bank
    WHERE "questionId" = $1
  `, [questionId]);

  if (existing.rows.length !== 1) {
    throw new Error(
      "VERIFIED_TRIVIA_BANK_REGISTRATION_REJECTED"
    );
  }
}
