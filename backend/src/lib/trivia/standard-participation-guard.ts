import "server-only";

import { db } from "@/lib/prisma";
import type {
  DbTransaction,
} from "@/lib/accounting/lock-fan-profile";

/**
 * Must be called inside a transaction after acquiring
 * the fan profile lock.
 *
 * Existing standard participation remains supported.
 * New automated multiple-question participation must
 * use personalised assignments.
 */
export async function assertStandardQuizParticipation(
  tx: DbTransaction,
  userId: number,
  quizId: number
) {
  const plan = db.raw.sql`
    SELECT CASE
      WHEN EXISTS (
        SELECT 1
        FROM public.trivia_quiz_assignments a
        WHERE a."userId" = ${userId}
          AND a."quizId" = ${quizId}
      ) THEN 1

      WHEN EXISTS (
        SELECT 1
        FROM public.trivia_automation_publications p
        WHERE p."quizId" = ${quizId}
          AND p."format" = 'MULTIPLE'
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.trivia_sessions s
        LEFT JOIN public.trivia_questions q
          ON q."id" = s."questionId"
        WHERE s."userId" = ${userId}
          AND (
            s."quizId" = ${quizId}
            OR q."quizId" = ${quizId}
          )
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.trivia_attempts a
        JOIN public.trivia_questions q
          ON q."id" = a."questionId"
        WHERE a."userId" = ${userId}
          AND q."quizId" = ${quizId}
      ) THEN 1

      ELSE 0
    END AS "blocked"
  `.returnsRow({
    blocked: "pg/int4@1",
  }).build();

  for await (const row of tx.query(plan)) {
    if (row.blocked === 0) {
      return;
    }
  }

  throw new Error("PERSONALISED_TRIVIA_REQUIRED");
}
