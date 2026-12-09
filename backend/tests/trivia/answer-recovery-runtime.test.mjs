import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { SignJWT } from "jose";
import pg from "pg";

import { requestContext } from "./request-context.mjs";

assert.equal(
  new URL(process.env.DATABASE_URL).hostname,
  "ep-calm-forest-b4w5tvz1.c-6.us-east-2.aws.neon.tech"
);

assert.equal(process.env.AI_TRIVIA_ENABLED, "false");
assert.equal(process.env.AI_POLLS_ENABLED, "false");

process.env.AUTH_SECRET =
  randomBytes(48).toString("hex");

const secret = new TextEncoder().encode(
  process.env.AUTH_SECRET
);

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 4,
});

const marker = `trivia-answer-${randomUUID()}`;

const records = {
  users: [],
  quizzes: [],
  questions: [],
};

let passed = 0;

const query = (sql, params = []) =>
  pool.query(sql, params);

function pass(message) {
  console.log(`PASS ${++passed}: ${message}`);
}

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

  const id = result.rows[0].id;

  records.users.push(id);

  await query(`
    INSERT INTO public.fan_profiles
      ("userId", "currentPoints",
       "totalPoints", "updatedAt")
    VALUES ($1, 100, 100, NOW())
  `, [id]);

  return id;
}

async function createQuestion(
  label,
  quizId = null,
  position = 0
) {
  const result = await query(`
    INSERT INTO public.trivia_questions
      (question, "optionA", "optionB",
       "optionC", "optionD", "correctOption",
       "pointsReward", "quizId",
       "questionOrder", explanation,
       status, "startsAt", "endsAt",
       "durationSeconds", "updatedAt")
    VALUES (
      $1, 'Correct option', 'Wrong option B',
      'Wrong option C', 'Wrong option D',
      'A', $2, $3, $4,
      'Temporary test explanation',
      'ACTIVE', NOW() - INTERVAL '1 hour',
      NULL, $5, NOW()
    )
    RETURNING id
  `, [
    `${marker}-${label}`,
    quizId === null ? 3 : 1,
    quizId,
    position,
    quizId === null ? 30 : null,
  ]);

  const id = result.rows[0].id;

  records.questions.push(id);

  return id;
}

async function createQuiz() {
  const result = await query(`
    INSERT INTO public.trivia_quizzes
      (title, status, "startsAt",
       "endsAt", "durationSeconds", "updatedAt")
    VALUES (
      $1, 'ACTIVE',
      NOW() - INTERVAL '1 hour',
      NULL, 150, NOW()
    )
    RETURNING id
  `, [`${marker}-quiz`]);

  const quizId = result.rows[0].id;

  records.quizzes.push(quizId);

  const questions = [];

  for (let index = 1; index <= 5; index++) {
    questions.push(
      await createQuestion(
        `quiz-question-${index}`,
        quizId,
        index
      )
    );
  }

  return { quizId, questions };
}

async function signedToken(userId) {
  const { createAuthenticationSession } = await import(
    "../../src/lib/authentication-session.ts"
  );

  const sessionId = await createAuthenticationSession(
    "fan",
    userId
  );

  return new SignJWT({
    userId,
    kind: "fan",
    sessionId,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(secret);
}

async function asFan(userId, operation) {
  const cookies = {};

  if (userId !== null) {
    cookies.sportyfanz_session =
      await signedToken(userId);
  }

  return requestContext.run(
    { cookies },
    operation
  );
}

async function snapshot(userId) {
  const profile = await query(`
    SELECT "currentPoints", "totalPoints"
    FROM public.fan_profiles
    WHERE "userId" = $1
  `, [userId]);

  const attempts = await query(`
    SELECT id, "questionId", "selectedOption",
           "isCorrect", "pointsAwarded"
    FROM public.trivia_attempts
    WHERE "userId" = $1
    ORDER BY id
  `, [userId]);

  const transactions = await query(`
    SELECT id, type, points, "referenceId",
           "referenceType", "balanceAfter"
    FROM public.point_transactions
    WHERE "userId" = $1
    ORDER BY id
  `, [userId]);

  const sessions = await query(`
    SELECT *
    FROM public.trivia_sessions
    WHERE "userId" = $1
    ORDER BY id
  `, [userId]);

  return {
    profile: profile.rows[0],
    attempts: attempts.rows,
    transactions: transactions.rows,
    sessions: sessions.rows,
  };
}

async function startSingle(
  userId,
  questionId,
  expired = false
) {
  const result = await query(`
    INSERT INTO public.trivia_sessions
      ("userId", "questionId",
       "durationSeconds", "startedAt", "expiresAt")
    VALUES (
      $1, $2, 30,
      NOW() - $3::integer * INTERVAL '1 second',
      NOW() + $4::integer * INTERVAL '1 second'
    )
    RETURNING id
  `, [
    userId,
    questionId,
    expired ? 31 : 0,
    expired ? -1 : 30,
  ]);

  return result.rows[0].id;
}

async function expireQuestion(userId, questionId) {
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

try {
  const { POST, GET } = await import(
    "../../src/app/api/trivia/answer/route.ts"
  );

  const { activateQuizQuestion } = await import(
    "../../src/lib/trivia/quiz-question-session.ts"
  );

  const { getCurrentUserId } = await import(
    "../../src/lib/auth.ts"
  );

  async function submit(
    userId,
    questionId,
    selectedOption = "A",
    viewer = userId
  ) {
    const headers = {
      "Content-Type": "application/json",
    };

    if (viewer !== null) {
      headers["X-Trivia-Viewer"] = String(viewer);
    }

    return asFan(userId, async () => {
      const response = await POST(
        new Request(
          "http://localhost/api/trivia/answer",
          {
            method: "POST",
            headers,
            body: JSON.stringify({
              questionId,
              selectedOption,
            }),
          }
        )
      );

      return {
        status: response.status,
        body: await response.json(),
      };
    });
  }

  async function recover(
    userId,
    questionId,
    viewer = userId
  ) {
    const headers = {};

    if (viewer !== null) {
      headers["X-Trivia-Viewer"] = String(viewer);
    }

    return asFan(userId, async () => {
      const response = await GET(
        new Request(
          "http://localhost/api/trivia/answer" +
            "?questionId=" +
            encodeURIComponent(questionId),
          { headers }
        )
      );

      return {
        status: response.status,
        body: await response.json(),
        cacheControl:
          response.headers.get("Cache-Control"),
      };
    });
  }

  function expectStatus(result, status) {
    assert.equal(
      result.status,
      status,
      JSON.stringify(result.body)
    );
  }

  function expectCode(result, status, code) {
    expectStatus(result, status);
    assert.equal(result.body.code, code);
  }

  console.log("\n===== AUTHENTICATION FIXTURES =====");

  const fanA = await createFan("fan-a");
  const fanB = await createFan("fan-b");
  const fanC = await createFan("fan-c");

  assert.equal(
    await asFan(fanA, getCurrentUserId),
    fanA
  );

  assert.equal(
    await asFan(null, getCurrentUserId),
    null
  );

  pass("Actual JWT authentication works with isolated cookies");

  const q1 = await createQuestion("correct-single");
  const q2 = await createQuestion("incorrect-single");
  const q3 = await createQuestion("concurrent-single");
  const q4 = await createQuestion("unstarted-single");
  const q5 = await createQuestion("expired-single");

  console.log("\n===== AUTHENTICATION AND IDENTITY =====");

  expectStatus(
    await submit(null, q1),
    401
  );

  pass("Guest cannot submit Trivia answers");

  expectCode(
    await recover(null, q1),
    401,
    "AUTH_REQUIRED"
  );

  pass("Guest cannot recover recorded answers");

  expectCode(
    await submit(fanA, q1, "A", fanB),
    409,
    "TRIVIA_IDENTITY_CHANGED"
  );

  expectCode(
    await recover(fanA, q1, fanB),
    409,
    "TRIVIA_IDENTITY_CHANGED"
  );

  pass("Submission and recovery reject viewer identity mismatch");

  expectCode(
    await recover(fanA, q1),
    404,
    "TRIVIA_ATTEMPT_NOT_FOUND"
  );

  pass("Unanswered question has no recoverable attempt");

  console.log("\n===== SESSION REQUIREMENTS =====");

  expectCode(
    await submit(fanA, q4),
    409,
    "TRIVIA_SESSION_REQUIRED"
  );

  pass("Timed question cannot be answered before activation");

  await startSingle(fanA, q5, true);

  expectCode(
    await submit(fanA, q5),
    409,
    "TRIVIA_SESSION_EXPIRED"
  );

  pass("Expired single question rejects answer submission");

  console.log("\n===== CORRECT SINGLE ANSWER =====");

  await startSingle(fanA, q1);

  const correct = await submit(fanA, q1);

  expectStatus(correct, 200);

  assert.equal(correct.body.success, true);
  assert.equal(correct.body.viewerUserId, fanA);
  assert.equal(correct.body.isCorrect, true);
  assert.equal(correct.body.pointsAwarded, 3);
  assert.equal(correct.body.balance, 103);
  assert.equal(correct.body.totalPoints, 103);
  assert.equal(correct.body.sessionCompleted, true);
  assert.equal(correct.body.sessionStatus, "COMPLETED");
  assert.equal(correct.body.correctAnswer, "Correct option");

  pass("Correct single answer awards exactly three Fan Points");

  const afterCorrect = await snapshot(fanA);

  assert.equal(afterCorrect.attempts.length, 1);
  assert.equal(afterCorrect.transactions.length, 1);

  const transaction = afterCorrect.transactions[0];

  assert.equal(transaction.points, 3);
  assert.equal(transaction.type, "PARTICIPATION");
  assert.equal(
    transaction.referenceType,
    "TRIVIA_ATTEMPT"
  );

  assert.equal(
    transaction.referenceId,
    String(correct.body.attemptId)
  );

  assert.equal(transaction.balanceAfter, 103);

  const completedSession = afterCorrect.sessions.find(
    (session) => session.questionId === q1
  );

  assert.ok(completedSession.completedAt);

  pass("Attempt, points ledger and completed session agree");

  console.log("\n===== DUPLICATE AND RECOVERY =====");

  expectCode(
    await submit(fanA, q1),
    409,
    "ALREADY_ATTEMPTED"
  );

  assert.deepEqual(
    await snapshot(fanA),
    afterCorrect
  );

  pass("Duplicate submission cannot modify accounting or sessions");

  const recovered = await recover(fanA, q1);

  expectStatus(recovered, 200);

  assert.equal(recovered.body.recovered, true);
  assert.equal(recovered.body.viewerUserId, fanA);
  assert.equal(
    recovered.body.attemptId,
    correct.body.attemptId
  );

  assert.equal(recovered.body.pointsAwarded, 3);
  assert.equal(recovered.body.isCorrect, true);
  assert.equal(recovered.body.feedbackAvailable, true);
  assert.equal(recovered.body.selectedOption, "A");
  assert.equal(recovered.body.balance, 103);
  assert.equal(recovered.body.sessionCompleted, true);
  assert.equal(
    recovered.cacheControl,
    "private, no-store"
  );

  pass("Recorded answer recovery returns original attempt and feedback");

  await Promise.all([
    recover(fanA, q1),
    recover(fanA, q1),
    recover(fanA, q1),
  ]);

  assert.deepEqual(
    await snapshot(fanA),
    afterCorrect
  );

  pass("Repeated concurrent recovery is read-only");

  expectCode(
    await recover(fanB, q1),
    404,
    "TRIVIA_ATTEMPT_NOT_FOUND"
  );

  pass("Another fan cannot recover the original fan's answer");

  await query(`
    UPDATE public.trivia_questions
    SET "endsAt" = NOW() - INTERVAL '1 second'
    WHERE id = $1
  `, [q1]);

  const historical = await recover(fanA, q1);

  expectStatus(historical, 200);

  assert.equal(
    historical.body.attemptId,
    correct.body.attemptId
  );

  assert.deepEqual(
    await snapshot(fanA),
    afterCorrect
  );

  pass("Recorded answer remains recoverable after publication closes");

  console.log("\n===== INCORRECT ANSWER =====");

  await startSingle(fanA, q2);

  const incorrect = await submit(fanA, q2, "B");

  expectStatus(incorrect, 200);

  assert.equal(incorrect.body.isCorrect, false);
  assert.equal(incorrect.body.pointsAwarded, 0);
  assert.equal(incorrect.body.balance, 103);
  assert.equal(incorrect.body.sessionCompleted, true);

  const afterIncorrect = await snapshot(fanA);

  assert.equal(afterIncorrect.attempts.length, 2);
  assert.equal(afterIncorrect.transactions.length, 1);

  pass("Incorrect answer records attempt without awarding points");

  const incorrectRecovery = await recover(fanA, q2);

  expectStatus(incorrectRecovery, 200);

  assert.equal(incorrectRecovery.body.isCorrect, false);
  assert.equal(incorrectRecovery.body.selectedOption, "B");
  assert.equal(incorrectRecovery.body.pointsAwarded, 0);

  pass("Incorrect answer recovery preserves recorded outcome");

  console.log("\n===== CONCURRENT ANSWER SUBMISSION =====");

  await startSingle(fanB, q3);

  const concurrent = await Promise.all([
    submit(fanB, q3),
    submit(fanB, q3),
    submit(fanB, q3),
  ]);

  const accepted = concurrent.filter(
    (result) => result.status === 200
  );

  const rejected = concurrent.filter(
    (result) => result.status === 409
  );

  assert.equal(
    accepted.length,
    1,
    JSON.stringify(concurrent)
  );

  assert.equal(rejected.length, 2);

  for (const result of rejected) {
    assert.equal(
      result.body.code,
      "ALREADY_ATTEMPTED"
    );
  }

  const afterConcurrent = await snapshot(fanB);

  assert.equal(afterConcurrent.attempts.length, 1);
  assert.equal(afterConcurrent.transactions.length, 1);
  assert.equal(afterConcurrent.profile.currentPoints, 103);
  assert.equal(afterConcurrent.profile.totalPoints, 103);

  pass("Three concurrent submissions produce one attempt and one reward");

  console.log("\n===== INDIVIDUAL QUIZ ANSWERS =====");

  const { quizId, questions } = await createQuiz();

  expectCode(
    await submit(fanC, questions[0]),
    409,
    "TRIVIA_SESSION_REQUIRED"
  );

  pass("Individual quiz answer requires an activated session");

  await activateQuizQuestion(
    fanC, quizId, questions[0]
  );

  const firstQuizAnswer = await submit(
    fanC, questions[0]
  );

  expectStatus(firstQuizAnswer, 200);

  assert.equal(firstQuizAnswer.body.pointsAwarded, 1);
  assert.equal(firstQuizAnswer.body.individualQuizQuestion, true);
  assert.equal(firstQuizAnswer.body.sessionCompleted, true);

  pass("Correct quiz answer completes its own session");

  const quizRecovery = await recover(
    fanC, questions[0]
  );

  expectStatus(quizRecovery, 200);

  assert.equal(quizRecovery.body.individualQuizQuestion, true);
  assert.equal(quizRecovery.body.sessionCompleted, true);
  assert.equal(
    quizRecovery.body.attemptId,
    firstQuizAnswer.body.attemptId
  );

  pass("Individual quiz answer recovery preserves completion");

  await activateQuizQuestion(
    fanC, quizId, questions[1]
  );

  const secondQuizAnswer = await submit(
    fanC, questions[1], "B"
  );

  expectStatus(secondQuizAnswer, 200);

  assert.equal(secondQuizAnswer.body.pointsAwarded, 0);

  pass("Incorrect quiz answer completes without reward");

  await activateQuizQuestion(
    fanC, quizId, questions[2]
  );

  await expireQuestion(
    fanC, questions[2]
  );

  expectCode(
    await submit(fanC, questions[2]),
    409,
    "TRIVIA_SESSION_EXPIRED"
  );

  pass("Expired quiz question rejects late answer");

  for (const questionId of questions.slice(3)) {
    await activateQuizQuestion(
      fanC, quizId, questionId
    );

    const answer = await submit(
      fanC, questionId
    );

    expectStatus(answer, 200);

    assert.equal(answer.body.pointsAwarded, 1);
    assert.equal(answer.body.sessionCompleted, true);
  }

  const finalQuiz = await snapshot(fanC);

  assert.equal(finalQuiz.attempts.length, 4);
  assert.equal(finalQuiz.transactions.length, 3);
  assert.equal(finalQuiz.sessions.length, 5);

  assert.equal(
    finalQuiz.attempts.filter(
      (attempt) => attempt.isCorrect
    ).length,
    3
  );

  assert.equal(finalQuiz.profile.currentPoints, 103);
  assert.equal(finalQuiz.profile.totalPoints, 103);

  pass("Mixed five-question quiz awards exactly three Fan Points");

  console.log("\n===== FINAL ACCOUNTING RECONCILIATION =====");

  for (const userId of records.users) {
    const state = await snapshot(userId);

    const attemptPoints = state.attempts.reduce(
      (sum, attempt) => sum + attempt.pointsAwarded,
      0
    );

    const ledgerPoints = state.transactions.reduce(
      (sum, transaction) => sum + transaction.points,
      0
    );

    assert.equal(attemptPoints, ledgerPoints);

    assert.equal(
      state.profile.currentPoints,
      100 + attemptPoints
    );

    assert.equal(
      state.profile.totalPoints,
      100 + attemptPoints
    );

    assert.equal(
      new Set(
        state.transactions.map(
          (transaction) => transaction.referenceId
        )
      ).size,
      state.transactions.length
    );
  }

  pass("All temporary fan balances reconcile with attempts and ledger");

} finally {
  console.log("\n===== TEMPORARY RECORD CLEANUP =====");

  try {
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      for (const table of [
        "point_transactions",
        "trivia_attempts",
        "trivia_sessions",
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
        "PASS: Temporary answer and accounting records removed"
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
  `\n===== ${passed} ANSWER AND RECOVERY CHECKPOINTS PASSED =====`
);

process.exitCode = 0;
