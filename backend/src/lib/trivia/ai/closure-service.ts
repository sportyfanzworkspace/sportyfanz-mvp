import "server-only";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

export async function closeExpiredGeneratedTrivia() {
  const client =
    await getDiscoveryPool().connect();

  try {
    await client.query("BEGIN");

    // Close generated questions first, preserving
    // the existing question-before-quiz lock order.
    // Serialize automated closure transactions.
    await client.query(`
      SELECT pg_advisory_xact_lock(74924, 12004)
    `);

    // Acquire question locks in ascending ID order.
    await client.query(`
      SELECT q."id"
      FROM public.trivia_questions q
      WHERE q."status" = 'ACTIVE'
        AND q."endsAt" <= transaction_timestamp()
        AND EXISTS (
          SELECT 1
          FROM public.trivia_question_verifications v
          WHERE v."questionId" = q."id"
            AND v."verified" = true
        )
      ORDER BY q."id"
      FOR UPDATE OF q
    `);

    const questions = await client.query(`
      UPDATE public.trivia_questions q
      SET
        "status" = 'CLOSED',
        "updatedAt" = NOW()
      WHERE
        q."status" = 'ACTIVE'
        AND q."endsAt" <= transaction_timestamp()
        AND EXISTS (
          SELECT 1
          FROM public.trivia_question_verifications v
          WHERE v."questionId" = q."id"
            AND v."verified" = true
        )
    `);

    const quizzes = await client.query(`
      UPDATE public.trivia_quizzes q
      SET
        "status" = 'CLOSED',
        "updatedAt" = NOW()
      WHERE
        q."status" = 'ACTIVE'
        AND q."endsAt" <= transaction_timestamp()
        AND EXISTS (
          SELECT 1
          FROM public.trivia_automation_publications p
          WHERE p."quizId" = q."id"
        )
    `);

    await client.query("COMMIT");

    return {
      closedQuestions:
        questions.rowCount ?? 0,
      closedQuizzes:
        quizzes.rowCount ?? 0,
    };

  } catch (error) {
    await client.query("ROLLBACK")
      .catch(() => {});

    throw error;

  } finally {
    client.release();
  }
}
