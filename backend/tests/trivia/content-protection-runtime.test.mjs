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

const marker = `trivia-content-${randomUUID()}`;

const records = {
  users: [],
  quizzes: [],
  questions: [],
  jobs: [],
  publications: [],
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


async function attachAIReward(
  quizId,
  maximumReward,
  questionCount = 5
) {
  const job = await query(`
    INSERT INTO public.trivia_generation_jobs
      ("jobKey", format, "questionCount",
       "scheduleDate", "scheduleSlot",
       "settingsRevision", "settingsSnapshot",
       status, stage, "startsAt", "endsAt",
       "completedAt", "updatedAt")
    VALUES (
      $1, 'MULTIPLE', $2,
      '2099-12-31', $3,
      1, $4,
      'COMPLETED', 'PUBLISHED',
      NOW() - INTERVAL '1 hour',
      NOW() + INTERVAL '1 day',
      NOW(),
      NOW()
    )
    RETURNING id
  `, [
    `${marker}-job-${quizId}`,
    questionCount,
    quizId,
    JSON.stringify({
      multipleQuizTotalReward: maximumReward,
    }),
  ]);

  const jobId = job.rows[0].id;

  records.jobs.push(jobId);

  const publication = await query(`
    INSERT INTO public.trivia_automation_publications
      ("jobId", "publicationKey", format,
       "quizId", "questionCount")
    VALUES ($1, $2, 'MULTIPLE', $3, $4)
    RETURNING id
  `, [
    jobId,
    `${marker}-publication-${quizId}`,
    quizId,
    questionCount,
  ]);

  records.publications.push(
    publication.rows[0].id
  );
}

try {
  const { GET: singleGET } = await import(
    "../../src/app/api/trivia/route.ts"
  );

  const { GET: catalogueGET } = await import(
    "../../src/app/api/trivia/quizzes/route.ts"
  );

  const { GET: quizGET } = await import(
    "../../src/app/api/trivia/quizzes/[quizId]/route.ts"
  );

  const { POST: answerPOST } = await import(
    "../../src/app/api/trivia/answer/route.ts"
  );

  const { activateQuizQuestion } = await import(
    "../../src/lib/trivia/quiz-question-session.ts"
  );

  async function readResponse(operation) {
    const response = await operation();

    const body = await response.json();

    assert.equal(
      response.status,
      200,
      JSON.stringify(body)
    );

    assert.equal(body.success, true);

    assert.equal(
      response.headers.get("Cache-Control"),
      "private, no-store"
    );

    return body;
  }

  async function readSingles(userId, presentation = false) {
    const url =
      "http://localhost/api/trivia" +
      (presentation ? "?presentation=card" : "");

    return asFan(userId, () =>
      readResponse(() =>
        singleGET(new Request(url))
      )
    );
  }

  async function readCatalogue(userId) {
    return asFan(userId, () =>
      readResponse(() =>
        catalogueGET(
          new Request(
            "http://localhost/api/trivia/quizzes"
          )
        )
      )
    );
  }

  async function readQuiz(userId, quizId) {
    return asFan(userId, () =>
      readResponse(() =>
        quizGET(
          new Request(
            `http://localhost/api/trivia/quizzes/${quizId}`
          ),
          {
            params: Promise.resolve({
              quizId: String(quizId),
            }),
          }
        )
      )
    );
  }

  async function submit(userId, questionId, option = "A") {
    return asFan(userId, () =>
      readResponse(() =>
        answerPOST(
          new Request(
            "http://localhost/api/trivia/answer",
            {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-Trivia-Viewer": String(userId),
              },
              body: JSON.stringify({
                questionId,
                selectedOption: option,
              }),
            }
          )
        )
      )
    );
  }

  function findQuestion(body, id) {
    const question = body.questions.find(
      (item) => item.id === id
    );

    assert.ok(
      question,
      `Question ${id} missing from response`
    );

    return question;
  }

  function assertNoAnswerLeak(question) {
    for (const key of [
      "correctOption",
      "correctAnswer",
      "isCorrect",
      "explanation",
    ]) {
      assert.equal(
        Object.hasOwn(question, key),
        false,
        `Unexpected answer field: ${key}`
      );
    }
  }

  function assertHidden(question) {
    assert.equal(question.contentRevealed, false);
    assert.equal(question.question, "");
    assert.deepEqual(question.options, []);
    assert.equal(question.imageUrl, null);
    assert.equal(question.imageAttribution, null);

    assertNoAnswerLeak(question);
  }

  function assertRevealed(question) {
    assert.equal(question.contentRevealed, true);
    assert.ok(question.question.includes(marker));
    assert.equal(question.options.length, 4);
    assert.ok(question.imageUrl);

    assertNoAnswerLeak(question);
  }

  console.log("\n===== DISPOSABLE DATABASE SAFETY =====");

  const expiredExisting = await query(`
    SELECT COUNT(*)::integer AS count
    FROM public.trivia_questions
    WHERE status = 'ACTIVE'
      AND "quizId" IS NULL
      AND "endsAt" <= NOW()
  `);

  assert.equal(
    expiredExisting.rows[0].count,
    0,
    "Unsafe state: unrelated expired standalone questions exist"
  );

  pass("No unrelated expired standalone questions require closure");

  const fanA = await createFan("fan-a");
  const fanB = await createFan("fan-b");
  const fanC = await createFan("fan-c");

  const single = await createQuestion("single");
  const standard = await createQuiz();
  const rounding = await createQuiz();



  await query(`
    UPDATE public.trivia_questions
    SET "imageUrl" =
      'https://example.invalid/trivia-test/' ||
      id::text || '.png'
    WHERE id = ANY($1::integer[])
  `, [records.questions]);

  pass("Temporary content and AI reward fixtures created");

  console.log("\n===== SINGLE QUESTION CONTENT PROTECTION =====");

  const unopened = await readSingles(fanA);

  const hiddenSingle = findQuestion(unopened, single);

  assertHidden(hiddenSingle);
  assert.equal(hiddenSingle.sessionStatus, "NOT_STARTED");

  pass("Unstarted single question hides text, options and image");

  const cardRequest = await readSingles(fanA, true);

  assertHidden(
    findQuestion(cardRequest, single)
  );

  pass("Card presentation parameter cannot bypass protection");

  const guestSingles = await readSingles(null);

  const guestSingle = findQuestion(
    guestSingles,
    single
  );

  assertRevealed(guestSingle);

  assert.equal(guestSingle.pointsReward, null);
  assert.equal(guestSingles.balance, null);
  assert.equal(guestSingles.totalPoints, null);
  assert.equal(guestSingles.viewerUserId, null);

  pass("Guest browsing remains available without reward information");

  await startSingle(fanA, single);

  const activeSingle = findQuestion(
    await readSingles(fanA),
    single
  );

  assertRevealed(activeSingle);
  assert.equal(activeSingle.sessionStatus, "ACTIVE");
  assert.equal(activeSingle.pointsReward, 3);

  pass("Active single question reveals its content");

  assertHidden(
    findQuestion(
      await readSingles(fanB),
      single
    )
  );

  pass("One fan's activation cannot reveal another fan's question");

  await expireQuestion(fanA, single);

  const expiredSingle = findQuestion(
    await readSingles(fanA),
    single
  );

  assertHidden(expiredSingle);
  assert.equal(expiredSingle.sessionStatus, "EXPIRED");

  pass("Expired single question content is hidden");

  console.log("\n===== QUIZ CONTENT PROTECTION =====");

  const initial = await readQuiz(
    fanA,
    standard.quizId
  );

  assert.equal(
    initial.quiz.timingMode,
    "INDIVIDUAL_QUESTION"
  );

  assert.equal(
    initial.quiz.questionDurationSeconds,
    30
  );

  assert.equal(
    initial.quiz.maximumAnsweringSeconds,
    150
  );

  assert.equal(initial.quiz.maxPoints, 5);


  assert.equal(
    initial.progress.nextQuestionId,
    standard.questions[0]
  );

  for (const question of initial.questions) {
    assertHidden(question);
  }

  pass("New quiz hides every question before activation");

  const guestQuiz = await readQuiz(
    null,
    standard.quizId
  );

  assert.equal(guestQuiz.progress, null);
  assert.equal(guestQuiz.quiz.maxPoints, null);

  for (const question of guestQuiz.questions) {
    assertRevealed(question);
    assert.equal(question.pointsReward, null);
    assert.equal(question.earnedPoints, null);
  }

  pass("Guest quiz browsing exposes no points or personal progress");

  const guestCatalogue = await readCatalogue(null);

  const guestCard = guestCatalogue.quizzes.find(
    (item) => item.id === standard.quizId
  );

  assert.ok(guestCard);
  assert.equal(guestCard.maxPoints, null);
  assert.equal(guestCard.earnedPoints, null);
  assert.equal(guestCard.completedCount, null);
  assert.equal(guestCard.isCompleted, null);

  pass("Guest quiz catalogue hides reward and completion information");

  await activateQuizQuestion(
    fanA,
    standard.quizId,
    standard.questions[0]
  );

  const activeQuiz = await readQuiz(
    fanA,
    standard.quizId
  );

  assertRevealed(activeQuiz.questions[0]);

  for (const question of activeQuiz.questions.slice(1)) {
    assertHidden(question);
  }

  pass("Only the currently activated quiz question is revealed");

  const independentQuiz = await readQuiz(
    fanB,
    standard.quizId
  );

  for (const question of independentQuiz.questions) {
    assertHidden(question);
  }

  pass("Quiz content activation is isolated by fan");

  console.log("\n===== STANDARD AI QUIZ REWARDS =====");

  // Establish existing participation before AI publication.


  await attachAIReward(standard.quizId, 5);


  const legacyIndividual = await readQuiz(
    fanA,
    standard.quizId
  );

  assert.equal(
    legacyIndividual.quiz.rewardMode,
    "PROPORTIONAL"
  );

  pass("Existing individual participant retains AI reward compatibility");

  const first = await submit(
    fanA,
    standard.questions[0]
  );

  assert.equal(first.pointsAwarded, 1);
  assert.equal(first.quizRewardSummary.maximumReward, 5);
  assert.equal(first.quizRewardSummary.earnedReward, 1);

  pass("AI quiz awards proportional reward from publication snapshot");

  const afterFirst = await readQuiz(
    fanA,
    standard.quizId
  );

  assert.equal(afterFirst.progress.answeredCount, 1);
  assert.equal(afterFirst.progress.correctAnswers, 1);

  assert.equal(
    afterFirst.progress.nextQuestionId,
    standard.questions[1]
  );

  assertRevealed(afterFirst.questions[0]);

  for (const question of afterFirst.questions.slice(1)) {
    assertHidden(question);
  }

  pass("Answering a question does not automatically reveal the next");

  await activateQuizQuestion(
    fanA,
    standard.quizId,
    standard.questions[1]
  );

  await expireQuestion(
    fanA,
    standard.questions[1]
  );

  const afterTimeout = await readQuiz(
    fanA,
    standard.quizId
  );

  assertHidden(afterTimeout.questions[1]);

  assert.equal(
    afterTimeout.questions[1].timedOut,
    true
  );

  assert.equal(
    afterTimeout.progress.timedOutCount,
    1
  );

  assert.equal(
    afterTimeout.progress.nextQuestionId,
    standard.questions[2]
  );

  pass("Timed-out quiz question is hidden and progression advances");

  for (let index = 2; index < 5; index++) {
    const questionId = standard.questions[index];

    await activateQuizQuestion(
      fanA,
      standard.quizId,
      questionId
    );

    const result = await submit(
      fanA,
      questionId,
      index === 3 ? "B" : "A"
    );

    assert.equal(
      result.pointsAwarded,
      index === 3 ? 0 : 1
    );
  }

  const completed = await readQuiz(
    fanA,
    standard.quizId
  );

  assert.equal(completed.progress.isCompleted, true);
  assert.equal(completed.progress.completedCount, 5);
  assert.equal(completed.progress.answeredCount, 4);
  assert.equal(completed.progress.correctAnswers, 3);
  assert.equal(completed.progress.incorrectAnswers, 1);
  assert.equal(completed.progress.timedOutCount, 1);
  assert.equal(completed.progress.earnedPoints, 3);
  assert.equal(completed.progress.nextQuestionId, null);

  pass("Completed AI quiz reports correct score, timeout and earned points");

  const catalogue = await readCatalogue(fanA);

  const completedCard = catalogue.quizzes.find(
    (item) => item.id === standard.quizId
  );

  assert.ok(completedCard);
  assert.equal(completedCard.isCompleted, true);
  assert.equal(completedCard.sessionStatus, "COMPLETED");
  assert.equal(completedCard.completedCount, 5);
  assert.equal(completedCard.earnedPoints, 3);

  pass("Quiz catalogue agrees with completed quiz progress");

  console.log("\n===== PROPORTIONAL REWARD ROUNDING =====");

  await activateQuizQuestion(
    fanB,
    rounding.quizId,
    rounding.questions[0]
  );

  await attachAIReward(rounding.quizId, 7);

  const expectedIncrements = [1, 1, 2, 1, 2];

  let accumulated = 0;

  for (let index = 0; index < 5; index++) {
    const questionId = rounding.questions[index];

    await activateQuizQuestion(
      fanB,
      rounding.quizId,
      questionId
    );

    const result = await submit(
      fanB,
      questionId
    );

    accumulated += expectedIncrements[index];

    assert.equal(
      result.pointsAwarded,
      expectedIncrements[index]
    );

    assert.equal(
      result.quizRewardSummary.earnedReward,
      accumulated
    );

    assert.equal(
      result.quizRewardSummary.maximumReward,
      7
    );
  }

  assert.equal(accumulated, 7);

  pass("Non-divisible AI reward rounds cumulatively without overpayment");

  const roundedQuiz = await readQuiz(
    fanB,
    rounding.quizId
  );

  assert.equal(roundedQuiz.progress.correctAnswers, 5);
  assert.equal(roundedQuiz.progress.earnedPoints, 7);
  assert.equal(roundedQuiz.progress.isCompleted, true);

  pass("Perfect quiz receives exactly its configured maximum reward");

  console.log("\n===== LEGACY COMPATIBILITY =====");

  await query(`
    INSERT INTO public.trivia_sessions
      ("userId", "quizId", "questionId",
       "durationSeconds", "startedAt", "expiresAt")
    VALUES (
      $1, $2, NULL, 150,
      NOW(), NOW() + INTERVAL '150 seconds'
    )
  `, [fanC, standard.quizId]);

  const legacy = await readQuiz(
    fanC,
    standard.quizId
  );

  assert.equal(legacy.quiz.timingMode, "LEGACY_SHARED");
  assert.equal(legacy.quiz.questionDurationSeconds, null);
  assert.equal(legacy.quiz.maximumAnsweringSeconds, 150);

  for (const question of legacy.questions) {
    assertRevealed(question);
  }

  pass("Existing legacy shared quiz remains compatible");

  console.log("\n===== FINAL AI ACCOUNTING RECONCILIATION =====");

  for (const [userId, expected] of [
    [fanA, 3],
    [fanB, 7],
    [fanC, 0],
  ]) {
    const state = await snapshot(userId);

    assert.equal(
      state.profile.currentPoints,
      100 + expected
    );

    assert.equal(
      state.profile.totalPoints,
      100 + expected
    );

    assert.equal(
      state.attempts.reduce(
        (sum, attempt) => sum + attempt.pointsAwarded,
        0
      ),
      expected
    );

    assert.equal(
      state.transactions.reduce(
        (sum, transaction) => sum + transaction.points,
        0
      ),
      expected
    );

    for (const transaction of state.transactions) {
      const attempt = state.attempts.find(
        (item) =>
          String(item.id) === transaction.referenceId
      );

      assert.ok(attempt);

      assert.equal(
        transaction.referenceType,
        "TRIVIA_ATTEMPT"
      );

      assert.equal(
        transaction.points,
        attempt.pointsAwarded
      );
    }
  }

  pass("AI rewards reconcile with fan balances, attempts and ledger");

} finally {
  console.log("\n===== TEMPORARY RECORD CLEANUP =====");

  try {
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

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
  `\n===== ${passed} CONTENT PROTECTION AND AI REWARD CHECKPOINTS PASSED =====`
);

process.exitCode = 0;
