import "server-only";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import {
  selectPersonalisedTriviaQuestions,
  type BankQuestionCandidate,
} from "./question-bank-selection";

type AssignmentRow = {
  id: number;
  userId: number;
  quizId: number;
  questionCount: number;
  maximumReward: number;
  questionDurationSeconds: number;
};

export async function ensurePersonalisedTriviaAssignment(
  userId: number,
  quizId: number
) {
  if (
    !Number.isSafeInteger(userId) ||
    userId <= 0 ||
    !Number.isSafeInteger(quizId) ||
    quizId <= 0
  ) {
    throw new Error("INVALID_TRIVIA_ASSIGNMENT_TARGET");
  }

  const client = await getDiscoveryPool().connect();

  try {
    await client.query("BEGIN");

    // Match the existing participation and accounting
    // lock order before checking previous activity.
    const user = await client.query(`
      SELECT "id"
      FROM public.users
      WHERE "id" = $1
        AND "status" = 'ACTIVE'
    `, [userId]);

    if (user.rows.length !== 1) {
      throw new Error("USER_NOT_ACTIVE");
    }

    const profile = await client.query(`
      SELECT "id"
      FROM public.fan_profiles
      WHERE "userId" = $1
      FOR UPDATE
    `, [userId]);

    if (profile.rows.length !== 1) {
      throw new Error("PROFILE_NOT_FOUND");
    }

    const existing = await client.query<AssignmentRow>(`
      SELECT *
      FROM public.trivia_quiz_assignments
      WHERE "userId" = $1
        AND "quizId" = $2
    `, [userId, quizId]);

    if (existing.rows.length === 1) {
      await client.query("COMMIT");

      return {
        mode: "PERSONALISED" as const,
        assignment: existing.rows[0],
        alreadyAssigned: true,
      };
    }

    const publication = await client.query(`
      SELECT
        q."id",
        q."endsAt",
        p."questionCount",
        j."settingsSnapshot"
      FROM public.trivia_quizzes q
      JOIN public.trivia_automation_publications p
        ON p."quizId" = q."id"
      JOIN public.trivia_generation_jobs j
        ON j."id" = p."jobId"
      WHERE q."id" = $1
        AND q."status" = 'ACTIVE'
        AND p."format" = 'MULTIPLE'
        AND (
          q."startsAt" IS NULL OR
          q."startsAt" <= clock_timestamp()
        )
        AND q."endsAt" > clock_timestamp()
      FOR UPDATE OF q
    `, [quizId]);

    if (publication.rows.length !== 1) {
      await client.query("COMMIT");

      return {
        mode: "STANDARD" as const,
        assignment: null,
        alreadyAssigned: false,
      };
    }

    // Never replace an existing participation session.
    const prior = await client.query(`
      SELECT EXISTS (
        SELECT 1
        FROM public.trivia_sessions s
        LEFT JOIN public.trivia_questions q
          ON q."id" = s."questionId"
        WHERE s."userId" = $1
          AND (
            s."quizId" = $2 OR
            q."quizId" = $2
          )

        UNION ALL

        SELECT 1
        FROM public.trivia_attempts a
        JOIN public.trivia_questions q
          ON q."id" = a."questionId"
        WHERE a."userId" = $1
          AND q."quizId" = $2
      ) AS "started"
    `, [userId, quizId]);

    if (prior.rows[0].started) {
      await client.query("COMMIT");

      return {
        mode: "STANDARD" as const,
        assignment: null,
        alreadyAssigned: false,
      };
    }

    const published = publication.rows[0];

    const settings = JSON.parse(
      published.settingsSnapshot
    );

    const questionCount = published.questionCount;
    const maximumReward =
      settings.multipleQuizTotalReward;

    if (
      !Number.isSafeInteger(questionCount) ||
      questionCount < 2 ||
      questionCount > 20 ||
      !Number.isSafeInteger(maximumReward) ||
      maximumReward < 0 ||
      maximumReward > 100
    ) {
      throw new Error(
        "INVALID_TRIVIA_ASSIGNMENT_CONFIGURATION"
      );
    }

    function parseSelection(value: unknown): string[] {
      const parsed = typeof value === "string"
        ? JSON.parse(value)
        : value;

      if (
        !Array.isArray(parsed) ||
        !parsed.length ||
        !parsed.every(
          item => typeof item === "string"
        )
      ) {
        throw new Error(
          "INVALID_TRIVIA_ASSIGNMENT_SELECTION"
        );
      }

      return parsed;
    }

    const allowedSports =
      parseSelection(settings.sports);

    const allowedDifficulties =
      parseSelection(settings.difficulties);

    const encountered = await client.query<{
      questionId: number;
      fingerprint: string | null;
    }>(`
      WITH encountered AS (
        SELECT a."questionId"
        FROM public.trivia_attempts a
        WHERE a."userId" = $1

        UNION

        SELECT s."questionId"
        FROM public.trivia_sessions s
        WHERE s."userId" = $1
          AND s."questionId" IS NOT NULL

        UNION

        SELECT q."id" AS "questionId"
        FROM public.trivia_sessions s
        JOIN public.trivia_questions q
          ON q."quizId" = s."quizId"
        WHERE s."userId" = $1

        UNION

        SELECT aq."questionId"
        FROM public.trivia_quiz_assignment_questions aq
        JOIN public.trivia_quiz_assignments a
          ON a."id" = aq."assignmentId"
        WHERE a."userId" = $1
      )
      SELECT
        e."questionId",
        v."fingerprint"
      FROM encountered e
      LEFT JOIN public.trivia_question_verifications v
        ON v."questionId" = e."questionId"
    `, [userId]);

    const excludedQuestionIds = new Set(
      encountered.rows.map(
        item => item.questionId
      )
    );

    const excludedFingerprints = new Set(
      encountered.rows.flatMap(
        item => item.fingerprint
          ? [item.fingerprint]
          : []
      )
    );

    const candidates =
      await client.query<BankQuestionCandidate>(`
        SELECT
          b."id",
          b."questionId",
          b."fingerprint",
          b."sport",
          b."difficulty",
          b."topic",
          b."isActive",
          b."reusableUntil"::text AS "reusableUntil",
          q."question",
          q."optionA",
          q."optionB",
          q."optionC",
          q."optionD",
          q."correctOption",
          q."explanation",
          q."imageUrl"
        FROM public.trivia_question_bank b
        JOIN public.trivia_questions q
          ON q."id" = b."questionId"
        JOIN public.trivia_question_verifications v
          ON v."questionId" = q."id"
        WHERE b."isActive" = true
          AND b."reusableUntil" > clock_timestamp()
          AND b."reusableUntil" >= $1
          AND v."verified" = true
          AND v."verifiedAt" IS NOT NULL
          AND v."fingerprint" = b."fingerprint"
          AND q."status" = 'ACTIVE'
          AND (
            q."startsAt" IS NULL OR
            q."startsAt" <= clock_timestamp()
          )
          AND q."endsAt" >= $1
          AND b."sport" = ANY($2::text[])
          AND b."difficulty" = ANY($3::text[])
      `, [
        published.endsAt,
        allowedSports,
        allowedDifficulties,
      ]);

    let selected;

    try {
      selected =
        selectPersonalisedTriviaQuestions({
          candidates: candidates.rows,
          questionCount,
          excludedQuestionIds,
          excludedFingerprints,
          allowedSports,
          allowedDifficulties,
          now: Date.now(),
        });
    } catch (error) {
      if (
        error instanceof Error &&
        error.message ===
          "INSUFFICIENT_FRESH_TRIVIA_QUESTIONS"
      ) {
        await client.query("ROLLBACK");

        return {
          mode: "INSUFFICIENT_BANK" as const,
          assignment: null,
          alreadyAssigned: false,
        };
      }

      throw error;
    }

    const inserted =
      await client.query<AssignmentRow>(`
        INSERT INTO public.trivia_quiz_assignments (
          "userId",
          "quizId",
          "questionCount",
          "maximumReward",
          "questionDurationSeconds"
        )
        VALUES ($1, $2, $3, $4, 30)
        RETURNING *
      `, [
        userId,
        quizId,
        questionCount,
        maximumReward,
      ]);

    const assignment = inserted.rows[0];

    for (const question of selected) {
      await client.query(`
        INSERT INTO
          public.trivia_quiz_assignment_questions (
            "assignmentId",
            "bankQuestionId",
            "questionId",
            "position",
            "questionText",
            "optionA",
            "optionB",
            "optionC",
            "optionD",
            "correctOption",
            "explanation",
            "imageUrl"
          )
        VALUES (
          $1, $2, $3, $4, $5, $6,
          $7, $8, $9, $10, $11, $12
        )
      `, [
        assignment.id,
        question.bankQuestionId,
        question.questionId,
        question.position,
        question.questionText,
        question.optionA,
        question.optionB,
        question.optionC,
        question.optionD,
        question.correctOption,
        question.explanation,
        question.imageUrl,
      ]);
    }

    await client.query("COMMIT");

    return {
      mode: "PERSONALISED" as const,
      assignment,
      alreadyAssigned: false,
    };

  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});

    throw error;

  } finally {
    client.release();
  }
}
