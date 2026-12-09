import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";

assert.equal(
  new URL(process.env.DATABASE_URL).hostname,
  "ep-calm-forest-b4w5tvz1.c-6.us-east-2.aws.neon.tech"
);

assert.equal(process.env.AI_TRIVIA_ENABLED, "false");
assert.equal(process.env.AI_POLLS_ENABLED, "false");

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 3,
});

const marker = `trivia-runtime-${randomUUID()}`;

const records = {
  users: [],
  quizzes: [],
  questions: [],
};

let passed = 0;

function pass(message) {
  console.log(`PASS ${++passed}: ${message}`);
}

const query = (sql, params = []) =>
  pool.query(sql, params);

async function createFan(label) {
  const result = await query(`
    INSERT INTO public.users
      (email, "passwordHash",
       "emailVerified", "updatedAt")
    VALUES ($1, $2, true, NOW())
    RETURNING id
  `, [
    `${marker}-${label}@example.invalid`,
    "TEST_ACCOUNT_NO_PASSWORD_LOGIN",
  ]);

  const userId = result.rows[0].id;

  records.users.push(userId);

  await query(`
    INSERT INTO public.fan_profiles
      ("userId", "currentPoints",
       "totalPoints", "updatedAt")
    VALUES ($1, 100, 100, NOW())
  `, [userId]);

  return userId;
}

async function createQuiz(
  label,
  questionCount = 5,
  endsAt = null
) {
  const result = await query(`
    INSERT INTO public.trivia_quizzes
      (title, description, status,
       "startsAt", "endsAt",
       "durationSeconds", "updatedAt")
    VALUES (
      $1, $2, 'ACTIVE',
      NOW() - INTERVAL '1 hour',
      $3, 150, NOW()
    )
    RETURNING id
  `, [
    `${marker}-${label}`,
    "Temporary Trivia runtime test quiz",
    endsAt,
  ]);

  const quizId = result.rows[0].id;

  records.quizzes.push(quizId);

  const questions = [];

  for (
    let position = 1;
    position <= questionCount;
    position += 1
  ) {
    const result = await query(`
      INSERT INTO public.trivia_questions
        (question, "optionA", "optionB",
         "optionC", "optionD",
         "correctOption", "pointsReward",
         "quizId", "questionOrder",
         status, "startsAt", "endsAt",
         "durationSeconds", "updatedAt")
      VALUES (
        $1, 'Option A', 'Option B',
        'Option C', 'Option D',
        'A', 1, $2, $3,
        'ACTIVE',
        NOW() - INTERVAL '1 hour',
        NULL, NULL, NOW()
      )
      RETURNING id
    `, [
      `${marker}-${label}-question-${position}`,
      quizId,
      position,
    ]);

    const questionId = result.rows[0].id;

    records.questions.push(questionId);
    questions.push(questionId);
  }

  return { quizId, questions };
}

async function getSessions(userId, questionId) {
  const result = await query(`
    SELECT *
    FROM public.trivia_sessions
    WHERE "userId" = $1
      AND "questionId" = $2
  `, [userId, questionId]);

  return result.rows;
}

async function expireSession(userId, questionId) {
  const result = await query(`
    UPDATE public.trivia_sessions
    SET
      "startedAt" = NOW() - INTERVAL '31 seconds',
      "expiresAt" = NOW() - INTERVAL '1 second'
    WHERE "userId" = $1
      AND "questionId" = $2
      AND "completedAt" IS NULL
  `, [userId, questionId]);

  assert.equal(result.rowCount, 1);
}

async function expectError(operation, codes) {
  const allowed = Array.isArray(codes)
    ? codes
    : [codes];

  await assert.rejects(
    operation,
    (error) => {
      assert.ok(
        allowed.includes(error.message),
        `Unexpected error: ${error.message}`
      );

      return true;
    }
  );
}

try {
  const { activateQuizQuestion } = await import(
    "../../src/lib/trivia/quiz-question-session.ts"
  );

  console.log("\n===== CREATE TEMPORARY FIXTURES =====");

  const fanA = await createFan("fan-a");
  const fanB = await createFan("fan-b");
  const fanC = await createFan("fan-c");
  const fanD = await createFan("fan-d");

  const { quizId, questions } =
    await createQuiz("manual-no-deadline");

  const [q1, q2, q3, q4, q5] = questions;

  pass("Isolated temporary fans and manual quiz created");

  console.log("\n===== ACTIVATION AND SEQUENCE =====");

  await expectError(
    () => activateQuizQuestion(fanA, quizId, q2),
    "TRIVIA_QUESTION_OUT_OF_SEQUENCE"
  );

  assert.equal(
    (await getSessions(fanA, q2)).length,
    0
  );

  pass("Cannot activate question two before question one");

  const first = await activateQuizQuestion(
    fanA,
    quizId,
    q1
  );

  assert.equal(first.status, "ACTIVE");
  assert.equal(first.durationSeconds, 30);
  assert.equal(first.questionId, q1);
  assert.equal(first.quizId, quizId);
  assert.equal(first.session.questionId, q1);
  assert.equal(first.session.quizId, null);

  assert.equal(
    Date.parse(first.session.expiresAt) -
      Date.parse(first.session.startedAt),
    30000
  );

  assert.ok(first.remainingSeconds > 0);
  assert.ok(first.remainingSeconds <= 30);

  pass("Manual quiz without publication deadline starts a 30-second session");

  const persisted = await getSessions(fanA, q1);

  assert.equal(persisted.length, 1);
  assert.equal(persisted[0].id, first.session.id);

  pass("Individual question session persisted in database");

  const repeated = await activateQuizQuestion(
    fanA,
    quizId,
    q1
  );

  assert.equal(
    repeated.session.id,
    first.session.id
  );

  assert.equal(
    Date.parse(repeated.session.startedAt),
    Date.parse(first.session.startedAt)
  );

  assert.equal(
    Date.parse(repeated.session.expiresAt),
    Date.parse(first.session.expiresAt)
  );

  pass("Repeated activation preserves original countdown");

  await expectError(
    () => activateQuizQuestion(fanA, quizId, q2),
    "TRIVIA_QUESTION_OUT_OF_SEQUENCE"
  );

  pass("Active unresolved question prevents skipping ahead");

  console.log("\n===== CONCURRENT ACTIVATION =====");

  const concurrent = await Promise.allSettled([
    activateQuizQuestion(fanB, quizId, q1),
    activateQuizQuestion(fanB, quizId, q1),
    activateQuizQuestion(fanB, quizId, q1),
  ]);

  for (const result of concurrent) {
    assert.equal(
      result.status,
      "fulfilled",
      result.reason?.message
    );
  }

  const concurrentSessions = concurrent.map(
    (result) => result.value.session
  );

  assert.equal(
    new Set(
      concurrentSessions.map((session) => session.id)
    ).size,
    1
  );

  assert.equal(
    new Set(
      concurrentSessions.map(
        (session) => Date.parse(session.expiresAt)
      )
    ).size,
    1
  );

  assert.equal(
    (await getSessions(fanB, q1)).length,
    1
  );

  pass("Concurrent activation creates exactly one persistent session");

  assert.notEqual(
    concurrentSessions[0].id,
    first.session.id
  );

  pass("Different fans receive independent question sessions");

  console.log("\n===== EXPIRY AND CONTINUATION =====");

  await expireSession(fanA, q1);

  const expired = (await getSessions(fanA, q1))[0];

  await expectError(
    () => activateQuizQuestion(fanA, quizId, q1),
    [
      "TRIVIA_SESSION_EXPIRED",
      "TRIVIA_QUESTION_OUT_OF_SEQUENCE",
    ]
  );

  const afterExpiry =
    (await getSessions(fanA, q1))[0];

  assert.equal(afterExpiry.id, expired.id);

  assert.equal(
    new Date(afterExpiry.expiresAt).getTime(),
    new Date(expired.expiresAt).getTime()
  );

  pass("Expired question cannot restart or extend countdown");

  const second = await activateQuizQuestion(
    fanA,
    quizId,
    q2
  );

  assert.equal(second.status, "ACTIVE");
  assert.equal(second.durationSeconds, 30);

  assert.notEqual(
    second.session.id,
    first.session.id
  );

  pass("Next question receives a fresh independent countdown");

  const unanswered = await query(`
    SELECT COUNT(*)::integer AS count
    FROM public.trivia_attempts
    WHERE "userId" = $1
      AND "questionId" = $2
  `, [fanA, q1]);

  assert.equal(unanswered.rows[0].count, 0);

  pass("Timeout does not create an answer attempt");

  for (const questionId of [q2, q3, q4, q5]) {
    if (questionId !== q2) {
      await activateQuizQuestion(
        fanA,
        quizId,
        questionId
      );
    }

    await expireSession(fanA, questionId);
  }

  await expectError(
    () => activateQuizQuestion(fanA, quizId, q5),
    "TRIVIA_SESSION_COMPLETED"
  );

  pass("Fully resolved quiz cannot restart its final question");

  console.log("\n===== PUBLICATION DEADLINE =====");

  const deadlineQuiz =
    await createQuiz("deadline-restricted", 2);

  const deadlineResult = await query(`
    UPDATE public.trivia_quizzes
    SET "endsAt" = NOW() + INTERVAL '20 seconds'
    WHERE id = $1
    RETURNING "endsAt"
  `, [deadlineQuiz.quizId]);

  const publicationDeadline = new Date(
    deadlineResult.rows[0].endsAt
  ).getTime();

  const limited = await activateQuizQuestion(
    fanC,
    deadlineQuiz.quizId,
    deadlineQuiz.questions[0]
  );

  assert.equal(limited.durationSeconds, 30);

  assert.ok(
    Date.parse(limited.session.expiresAt) <=
      publicationDeadline
  );

  assert.ok(limited.remainingSeconds <= 20);

  pass("Question session cannot exceed parent publication deadline");

  await query(`
    UPDATE public.trivia_quizzes
    SET "endsAt" = NOW() - INTERVAL '1 second'
    WHERE id = $1
  `, [deadlineQuiz.quizId]);

  await expectError(
    () => activateQuizQuestion(
      fanD,
      deadlineQuiz.quizId,
      deadlineQuiz.questions[0]
    ),
    "TRIVIA_ACTIVITY_CLOSED"
  );

  assert.equal(
    (
      await getSessions(
        fanD,
        deadlineQuiz.questions[0]
      )
    ).length,
    0
  );

  pass("Closed quiz cannot create a new question session");

  console.log("\n===== LEGACY SESSION COMPATIBILITY =====");

  const legacy = await query(`
    INSERT INTO public.trivia_sessions
      ("userId", "quizId", "questionId",
       "durationSeconds", "startedAt", "expiresAt")
    VALUES (
      $1, $2, NULL, 150,
      NOW(), NOW() + INTERVAL '150 seconds'
    )
    RETURNING id, "expiresAt"
  `, [fanC, quizId]);

  await expectError(
    () => activateQuizQuestion(fanC, quizId, q1),
    "LEGACY_QUIZ_SESSION"
  );

  const legacyAfter = await query(`
    SELECT id, "expiresAt"
    FROM public.trivia_sessions
    WHERE id = $1
  `, [legacy.rows[0].id]);

  assert.equal(legacyAfter.rows.length, 1);

  assert.equal(
    new Date(legacyAfter.rows[0].expiresAt).getTime(),
    new Date(legacy.rows[0].expiresAt).getTime()
  );

  assert.equal(
    (await getSessions(fanC, q1)).length,
    0
  );

  pass("Existing shared session remains unchanged");

  console.log("\n===== ACCOUNT AND PROFILE PROTECTION =====");

  await query(`
    DELETE FROM public.fan_profiles
    WHERE "userId" = $1
  `, [fanD]);

  await expectError(
    () => activateQuizQuestion(fanD, quizId, q1),
    "PROFILE_NOT_FOUND"
  );

  pass("Fan without profile cannot activate Trivia");

  await expectError(
    () => activateQuizQuestion(-1, quizId, q1),
    "USER_NOT_ACTIVE"
  );

  pass("Nonexistent account cannot activate Trivia");

  console.log("\n===== REWARD INTEGRITY =====");

  const balances = await query(`
    SELECT "currentPoints", "totalPoints"
    FROM public.fan_profiles
    WHERE "userId" = ANY($1::integer[])
  `, [records.users]);

  assert.equal(balances.rows.length, 3);

  for (const row of balances.rows) {
    assert.equal(row.currentPoints, 100);
    assert.equal(row.totalPoints, 100);
  }

  pass("Activation and timeout do not change Fan Points balances");

  const attempts = await query(`
    SELECT COUNT(*)::integer AS count
    FROM public.trivia_attempts
    WHERE "userId" = ANY($1::integer[])
  `, [records.users]);

  assert.equal(attempts.rows[0].count, 0);

  pass("Session lifecycle creates no answer attempts");

} finally {
  console.log("\n===== TEMPORARY RECORD CLEANUP =====");

  try {
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      await client.query(`
        DELETE FROM public.trivia_attempts
        WHERE "userId" = ANY($1::integer[])
      `, [records.users]);

      await client.query(`
        DELETE FROM public.trivia_sessions
        WHERE "userId" = ANY($1::integer[])
      `, [records.users]);

      await client.query(`
        DELETE FROM public.trivia_questions
        WHERE id = ANY($1::integer[])
      `, [records.questions]);

      await client.query(`
        DELETE FROM public.trivia_quizzes
        WHERE id = ANY($1::integer[])
      `, [records.quizzes]);

      await client.query(`
        DELETE FROM public.fan_profiles
        WHERE "userId" = ANY($1::integer[])
      `, [records.users]);

      await client.query(`
        DELETE FROM public.users
        WHERE id = ANY($1::integer[])
      `, [records.users]);

      await client.query("COMMIT");

      console.log(
        "PASS: Only temporary Trivia test records removed"
      );

    } catch (error) {
      await client.query("ROLLBACK");
      console.error("Cleanup marker:", marker);
      console.error("Temporary record IDs:", records);
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await pool.end();
  }
}

console.log(
  `\n===== ${passed} DATABASE SESSION TEST CHECKPOINTS PASSED =====`
);

process.exitCode = 0;
