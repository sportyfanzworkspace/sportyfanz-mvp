import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";

export function createPersonalisedFixtures() {
  assert.ok(process.env.TEST_DATABASE_URL);

  assert.equal(
    process.env.DATABASE_URL,
    process.env.TEST_DATABASE_URL
  );

  const url = new URL(
    process.env.TEST_DATABASE_URL
  );

  assert.equal(
    url.hostname,
    "ep-calm-forest-b4w5tvz1.c-6.us-east-2.aws.neon.tech"
  );

  assert.equal(
    decodeURIComponent(url.pathname),
    "/sportyfanzdb"
  );

  assert.equal(
    url.searchParams.get("sslmode"),
    "verify-full"
  );

  assert.equal(
    process.env.AI_TRIVIA_ENABLED,
    "false"
  );

  assert.equal(
    process.env.AI_POLLS_ENABLED,
    "false"
  );

  const pool = new pg.Pool({
    connectionString: process.env.TEST_DATABASE_URL,
    max: 4,
    connectionTimeoutMillis: 10000,
    statement_timeout: 20000,
    lock_timeout: 5000,
  });

  const marker =
    `personalised-trivia-${randomUUID()}`;

  const records = {
    users: [],
    quizzes: [],
    questions: [],
    jobs: [],
    publications: [],
  };

  const deadline = new Date(
    Date.now() + 3600000
  ).toISOString();

  const query = (sql, params = []) =>
    pool.query(sql, params);

  async function createFan(label) {
    const result = await query(`
      INSERT INTO public.users (
        email,
        "passwordHash",
        "emailVerified",
        "updatedAt"
      )
      VALUES ($1, $2, true, NOW())
      RETURNING id
    `, [
      `${marker}-${label}@example.invalid`,
      "TEST_ACCOUNT_NO_PASSWORD_LOGIN",
    ]);

    const userId = result.rows[0].id;

    records.users.push(userId);

    await query(`
      INSERT INTO public.fan_profiles (
        "userId",
        "currentPoints",
        "totalPoints",
        "updatedAt"
      )
      VALUES ($1, 100, 100, NOW())
    `, [userId]);

    return userId;
  }

  async function createQuiz(label) {
    const quiz = await query(`
      INSERT INTO public.trivia_quizzes (
        title,
        status,
        "startsAt",
        "endsAt",
        "durationSeconds",
        "updatedAt"
      )
      VALUES (
        $1,
        'ACTIVE',
        NOW() - INTERVAL '1 hour',
        $2,
        150,
        NOW()
      )
      RETURNING id
    `, [
      `${marker}-${label}`,
      deadline,
    ]);

    const quizId = quiz.rows[0].id;

    records.quizzes.push(quizId);

    const settings = {
      multipleQuizTotalReward: 17,
      sports: ["FOOTBALL", "BASKETBALL"],
      difficulties: ["EASY"],
    };

    const job = await query(`
      INSERT INTO public.trivia_generation_jobs (
        "jobKey",
        format,
        "questionCount",
        "scheduleDate",
        "scheduleSlot",
        "settingsRevision",
        "settingsSnapshot",
        status,
        stage,
        "startsAt",
        "endsAt",
        "completedAt",
        "updatedAt"
      )
      VALUES (
        $1, 'MULTIPLE', 5,
        '2099-12-31', $2,
        1, $3,
        'COMPLETED', 'PUBLISHED',
        NOW() - INTERVAL '1 hour',
        $4, NOW(), NOW()
      )
      RETURNING id
    `, [
      `${marker}-job-${quizId}`,
      quizId,
      JSON.stringify(settings),
      deadline,
    ]);

    const jobId = job.rows[0].id;

    records.jobs.push(jobId);

    const publication = await query(`
      INSERT INTO public.trivia_automation_publications (
        "jobId",
        "publicationKey",
        format,
        "quizId",
        "questionCount"
      )
      VALUES ($1, $2, 'MULTIPLE', $3, 5)
      RETURNING id
    `, [
      jobId,
      `${marker}-publication-${quizId}`,
      quizId,
    ]);

    records.publications.push(
      publication.rows[0].id
    );

    return { quizId, jobId };
  }

  async function createVerifiedQuestion(
    quizId,
    jobId,
    position
  ) {
    const fingerprint =
      `${marker}-${quizId}-${position}`;

    const sport =
      position <= 7
        ? "FOOTBALL"
        : "BASKETBALL";

    const question = await query(`
      INSERT INTO public.trivia_questions (
        question,
        "optionA",
        "optionB",
        "optionC",
        "optionD",
        "correctOption",
        "pointsReward",
        "quizId",
        "questionOrder",
        explanation,
        status,
        "startsAt",
        "endsAt",
        "durationSeconds",
        "updatedAt"
      )
      VALUES (
        $1,
        'Correct test answer',
        'Wrong answer B',
        'Wrong answer C',
        'Wrong answer D',
        'A',
        0,
        $2,
        $3,
        'Synthetic test explanation',
        'ACTIVE',
        NOW() - INTERVAL '1 hour',
        $4,
        NULL,
        NOW()
      )
      RETURNING id
    `, [
      fingerprint,
      quizId,
      position,
      deadline,
    ]);

    const questionId = question.rows[0].id;

    records.questions.push(questionId);

    await query(`
      INSERT INTO public.trivia_question_verifications (
        "jobId",
        "questionOrder",
        fingerprint,
        sport,
        difficulty,
        topic,
        verified,
        reason,
        "sourceUrls",
        "questionId",
        "verifiedAt",
        "updatedAt"
      )
      VALUES (
        $1, $2, $3, $4,
        'EASY',
        'Synthetic runtime fixture',
        true,
        'Test-only verification',
        '[]',
        $5,
        NOW(),
        NOW()
      )
    `, [
      jobId,
      position,
      fingerprint,
      sport,
      questionId,
    ]);

    const {
      registerVerifiedTriviaBankQuestion,
    } = await import(
      "../../src/lib/trivia/ai/question-bank-service.ts"
    );

    const client = await pool.connect();

    try {
      await registerVerifiedTriviaBankQuestion(
        client,
        questionId
      );
    } finally {
      client.release();
    }

    return questionId;
  }

  async function assignedQuestions(assignmentId) {
    const result = await query(`
      SELECT *
      FROM public.trivia_quiz_assignment_questions
      WHERE "assignmentId" = $1
      ORDER BY position
    `, [assignmentId]);

    return result.rows;
  }

  async function snapshot(userId) {
    const profile = await query(`
      SELECT "currentPoints", "totalPoints"
      FROM public.fan_profiles
      WHERE "userId" = $1
    `, [userId]);

    const transactions = await query(`
      SELECT
        points,
        "referenceId",
        "referenceType",
        "balanceAfter"
      FROM public.point_transactions
      WHERE "userId" = $1
      ORDER BY id
    `, [userId]);

    return {
      profile: profile.rows[0],
      transactions: transactions.rows,
    };
  }

  async function cleanup() {
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      await client.query(`
        DELETE FROM public.trivia_quiz_assignments
        WHERE "userId" = ANY($1::integer[])
      `, [records.users]);

      await client.query(`
        DELETE FROM public.trivia_question_bank
        WHERE "questionId" = ANY($1::integer[])
      `, [records.questions]);

      await client.query(`
        DELETE FROM public.trivia_question_verifications
        WHERE "jobId" = ANY($1::integer[])
      `, [records.jobs]);

      await client.query(`
        DELETE FROM public.trivia_automation_publications
        WHERE id = ANY($1::integer[])
      `, [records.publications]);

      await client.query(`
        DELETE FROM public.trivia_generation_jobs
        WHERE id = ANY($1::integer[])
      `, [records.jobs]);

      for (const table of [
        "point_transactions",
        "trivia_attempts",
        "trivia_sessions",
        "authentication_sessions",
        "fan_profiles",
      ]) {
        await client.query(
          `DELETE FROM public.${table}
           WHERE "userId" = ANY($1::integer[])`,
          [records.users]
        );
      }

      await client.query(`
        DELETE FROM public.trivia_questions
        WHERE id = ANY($1::integer[])
      `, [records.questions]);

      await client.query(`
        DELETE FROM public.trivia_quizzes
        WHERE id = ANY($1::integer[])
      `, [records.quizzes]);

      await client.query(`
        DELETE FROM public.users
        WHERE id = ANY($1::integer[])
      `, [records.users]);

      await client.query("COMMIT");

      console.log(
        "PASS: Personalised runtime fixtures removed"
      );

    } catch (error) {
      await client.query("ROLLBACK");

      console.error("Cleanup marker:", marker);
      console.error("Temporary record IDs:", records);

      throw error;

    } finally {
      client.release();
      await pool.end();
    }
  }

  return {
    marker,
    records,
    query,
    createFan,
    createQuiz,
    createVerifiedQuestion,
    assignedQuestions,
    snapshot,
    cleanup,
  };
}
