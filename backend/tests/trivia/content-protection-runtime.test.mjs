import assert from "node:assert/strict";
import {
  randomUUID,
  randomBytes,
  createHash,
} from "node:crypto";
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

  // AI_REWARD_IMAGE_FIXTURE
  // Represent the image associations created by
  // an actual automated Trivia publication.

  const existingQuestions = await query(`
    SELECT
      id,
      question,
      "questionOrder",
      "imageUrl"
    FROM public.trivia_questions
    WHERE "quizId" = $1
    ORDER BY "questionOrder"
  `, [quizId]);

  assert.equal(
    existingQuestions.rows.length,
    questionCount
  );

  const manifest = {
    questions: {},
    cover: null,
  };

  for (const question of existingQuestions.rows) {
    const order = question.questionOrder;

    assert.ok(Number.isInteger(order));
    assert.ok(order >= 1);
    assert.ok(order <= questionCount);

    if (question.imageUrl) {
      manifest.questions[String(order)] = {
        imageUrl: question.imageUrl,

        fingerprint: createHash("sha256")
          .update(`${marker}-quiz-image-${question.id}`)
          .digest("hex"),

        sizeBytes: 50000,
        width: 1200,
        height: 675,

        generationModel: "fixture-internal-graphic",
        verificationModel: "fixture-verifier",

        sourceType: "INTERNAL_GRAPHIC",
        provenance: null,
        fallbackReason: null,

        verified: true,
        previewSafe: false,
        verifiedAt: new Date().toISOString(),
      };
    }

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
        $1, $2, $3,
        'Football',
        'EASY',
        'Synthetic AI reward fixture',
        true,
        'Test-only verification',
        '[]',
        $4,
        NOW(),
        NOW()
      )
    `, [
      jobId,
      order,
      createHash("sha256")
        .update(question.question)
        .digest("hex"),
      question.id,
    ]);
  }

  await query(`
    UPDATE public.trivia_generation_jobs
    SET "imageManifest" = $2
    WHERE id = $1
  `, [
    jobId,
    JSON.stringify(manifest),
  ]);


}


async function attachApprovedPreview(questionId) {
  const {
    createTriviaPreviewFingerprint,
  } = await import(
    "../../src/lib/trivia/ai/image-preview-fingerprint.ts"
  );

  const result = await query(`
    SELECT
      question,
      "optionA",
      "optionB",
      "optionC",
      "optionD",
      "correctOption"
    FROM public.trivia_questions
    WHERE id = $1
  `, [questionId]);

  assert.equal(result.rowCount, 1);

  const originalQuestion = {
    ...result.rows[0],
    sport: "Football",
    difficulty: "EASY",
    topic: "Football rules",
    explanation: "Temporary runtime fixture",
    sourceUrls: [],
    imagePrompt: "Neutral football illustration",
    imageSelection: {
      mode: "GENERAL_SPORT",
      subjects: [],
    },
  };

  const imageUrl =
    "https://www.sportyfanz.com/uploads/sportyfanz/trivia/" +
    randomUUID() +
    ".webp";

  const image = {
    imageUrl,
    fingerprint: createHash("sha256")
      .update(marker + questionId)
      .digest("hex"),
    sizeBytes: 50000,
    width: 1200,
    height: 675,
    generationModel: "fixture-image-model",
    verificationModel: "fixture-visual-verifier",
    sourceType: "INTERNAL_GRAPHIC",
    provenance: null,
    fallbackReason: null,
    verified: true,
    previewSafe: true,
    previewQuestionFingerprint:
      createTriviaPreviewFingerprint(
        originalQuestion
      ),
    previewImageSelection: null,
    verifiedAt: new Date().toISOString(),
  };

  const generatedContent = {
    format: "SINGLE",
    title: "Temporary preview fixture",
    description: "Isolated runtime test",
    questions: [originalQuestion],
  };

  const manifest = {
    questions: { "1": image },
    cover: null,
  };

  const job = await query(`
    INSERT INTO public.trivia_generation_jobs (
      "jobKey", format, "questionCount",
      "scheduleDate", "scheduleSlot",
      "settingsRevision", "settingsSnapshot",
      status, stage, "startsAt", "endsAt",
      "generatedContent", "imageManifest",
      "completedAt", "updatedAt"
    )
    VALUES (
      $1, 'SINGLE', 1,
      '2099-12-31', $2,
      1, '{}',
      'COMPLETED', 'PUBLISHED',
      NOW() - INTERVAL '1 hour',
      NOW() + INTERVAL '1 day',
      $3, $4, NOW(), NOW()
    )
    RETURNING id
  `, [
    `${marker}-preview-job-${questionId}`,
    questionId,
    JSON.stringify(generatedContent),
    JSON.stringify(manifest),
  ]);

  const jobId = job.rows[0].id;

  records.jobs.push(jobId);

  await query(`
    INSERT INTO public.trivia_question_verifications (
      "jobId", "questionOrder",
      fingerprint, sport, difficulty, topic,
      verified, reason, "sourceUrls",
      "questionId", "verifiedAt", "updatedAt"
    )
    VALUES (
      $1, 1, $2,
      'Football', 'EASY', 'Football rules',
      true, 'Runtime fixture', '[]',
      $3, NOW(), NOW()
    )
  `, [
    jobId,
    createHash("sha256")
      .update(originalQuestion.question)
      .digest("hex"),
    questionId,
  ]);

  const publication = await query(`
    INSERT INTO public.trivia_automation_publications (
      "jobId", "publicationKey",
      format, "questionId", "questionCount"
    )
    VALUES ($1, $2, 'SINGLE', $3, 1)
    RETURNING id
  `, [
    jobId,
    `${marker}-preview-publication-${questionId}`,
    questionId,
  ]);

  const publicationId =
    publication.rows[0].id;

  records.publications.push(publicationId);

  await query(`
    UPDATE public.trivia_questions
    SET "imageUrl" = $2
    WHERE id = $1
  `, [questionId, imageUrl]);

  return {
    questionId,
    jobId,
    publicationId,
    imageUrl,
    image,
    manifest,
    generatedContent,
    originalQuestion,
  };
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


  console.log(
    "\n===== APPROVED PREVIEW CONTENT PROTECTION ====="
  );

  const previewQuestionId =
    await createQuestion("approved-preview");

  const previewFixture =
    await attachApprovedPreview(previewQuestionId);

  async function readPreview(userId = fanA) {
    return findQuestion(
      await readSingles(userId),
      previewQuestionId
    );
  }

  async function assertNoPreview() {
    const question = await readPreview();

    assertHidden(question);

    assert.equal(
      question.previewImageUrl,
      null
    );

    assert.equal(
      question.previewImageAttribution,
      null
    );
  }

  async function replaceManifest(manifest) {
    await query(`
      UPDATE public.trivia_generation_jobs
      SET "imageManifest" = $2
      WHERE id = $1
    `, [
      previewFixture.jobId,
      JSON.stringify(manifest),
    ]);
  }

  const approvedPreview = await readPreview();

  assertHidden(approvedPreview);

  assert.equal(
    approvedPreview.previewImageUrl,
    previewFixture.imageUrl
  );

  assert.equal(
    approvedPreview.previewImageAttribution,
    null
  );

  assert.equal(
    approvedPreview.sessionStatus,
    "NOT_STARTED"
  );

  pass("Approved preview available without revealing protected content");

  const guestPreview = await readPreview(null);

  assertRevealed(guestPreview);

  assert.equal(
    guestPreview.previewImageUrl,
    previewFixture.imageUrl
  );

  assert.equal(
    guestPreview.pointsReward,
    null
  );

  pass("Guest preview available without reward information");

  const manualPreview = findQuestion(
    await readSingles(fanB),
    single
  );

  assert.equal(
    manualPreview.previewImageUrl,
    null
  );

  assert.equal(
    manualPreview.previewImageAttribution,
    null
  );

  pass("Manual Trivia retains generic preview");

  for (const [label, mutate] of [
    ["missing preview approval", image => {
      delete image.previewSafe;
    }],

    ["explicitly unsafe preview", image => {
      image.previewSafe = false;
    }],

    ["invalid preview fingerprint", image => {
      image.previewQuestionFingerprint =
        "0".repeat(64);
    }],

    ["unverified image", image => {
      image.verified = false;
    }],

    ["invalid image fingerprint", image => {
      image.fingerprint = "invalid";
    }],

    ["oversized image", image => {
      image.sizeBytes = 1048577;
    }],

    ["incorrect image URL", image => {
      image.imageUrl =
        "https://example.invalid/wrong.webp";
    }],
  ]) {
    const manifest = structuredClone(
      previewFixture.manifest
    );

    mutate(manifest.questions["1"]);

    await replaceManifest(manifest);

    await assertNoPreview();

    pass(`Preview rejected: ${label}`);
  }

  await replaceManifest({
    questions: {
      "2": previewFixture.image,
    },
    cover: null,
  });

  await assertNoPreview();

  pass("Incorrect manifest position cannot approve preview");

  await replaceManifest({
    questions: {
      "1": previewFixture.image,
      "2": previewFixture.image,
    },
    cover: null,
  });

  await assertNoPreview();

  pass("Duplicate manifest images cannot approve preview");

  await replaceManifest(
    previewFixture.manifest
  );

  for (const [field, replacement] of [
    ["question", `${marker}-edited-question`],
    ["optionA", "Edited option A"],
    ["optionB", "Edited option B"],
    ["optionC", "Edited option C"],
    ["optionD", "Edited option D"],
    ["correctOption", "B"],
  ]) {
    await query(`
      UPDATE public.trivia_questions
      SET "${field}" = $2
      WHERE id = $1
    `, [previewQuestionId, replacement]);

    await assertNoPreview();

    await query(`
      UPDATE public.trivia_questions
      SET "${field}" = $2
      WHERE id = $1
    `, [
      previewQuestionId,
      previewFixture.originalQuestion[field],
    ]);

    pass(`Editing ${field} invalidates preview`);
  }

  await query(`
    UPDATE public.trivia_generation_jobs
    SET "generatedContent" = NULL
    WHERE id = $1
  `, [previewFixture.jobId]);

  await assertNoPreview();

  pass("Missing original generated content prevents preview");

  await query(`
    UPDATE public.trivia_generation_jobs
    SET "generatedContent" = $2
    WHERE id = $1
  `, [
    previewFixture.jobId,
    "{invalid-json",
  ]);

  await assertNoPreview();

  pass("Malformed original generated content prevents preview");

  await query(`
    UPDATE public.trivia_generation_jobs
    SET "generatedContent" = $2
    WHERE id = $1
  `, [
    previewFixture.jobId,
    JSON.stringify(
      previewFixture.generatedContent
    ),
  ]);

  await query(`
    UPDATE public.trivia_question_verifications
    SET "questionOrder" = 2
    WHERE "jobId" = $1
  `, [previewFixture.jobId]);

  await assertNoPreview();

  pass("Incorrect verification position prevents preview");

  await query(`
    UPDATE public.trivia_question_verifications
    SET "questionOrder" = 1,
        sport = 'Basketball'
    WHERE "jobId" = $1
  `, [previewFixture.jobId]);

  await assertNoPreview();

  pass("Incorrect verification sport prevents preview");

  await query(`
    UPDATE public.trivia_question_verifications
    SET sport = 'Football'
    WHERE "jobId" = $1
  `, [previewFixture.jobId]);

  const unrelatedQuestion =
    await createQuestion("unrelated-publication");

  await query(`
    UPDATE public.trivia_automation_publications
    SET "questionId" = $2
    WHERE id = $1
  `, [
    previewFixture.publicationId,
    unrelatedQuestion,
  ]);

  await assertNoPreview();

  pass("Publication belonging to another question cannot approve preview");

  await query(`
    UPDATE public.trivia_automation_publications
    SET "questionId" = $2
    WHERE id = $1
  `, [
    previewFixture.publicationId,
    previewQuestionId,
  ]);

  const restoredPreview =
    await readPreview();

  assertHidden(restoredPreview);

  assert.equal(
    restoredPreview.previewImageUrl,
    previewFixture.imageUrl
  );

  pass("Restoring valid approval context restores preview");

  await startSingle(fanA, previewQuestionId);

  const activePreview = await readPreview();

  assertRevealed(activePreview);

  assert.equal(
    activePreview.imageUrl,
    previewFixture.imageUrl
  );

  assert.equal(
    activePreview.sessionStatus,
    "ACTIVE"
  );

  pass("Activation reveals full question and approved image");

  const otherFanPreview =
    await readPreview(fanB);

  assertHidden(otherFanPreview);

  assert.equal(
    otherFanPreview.previewImageUrl,
    previewFixture.imageUrl
  );

  pass("Preview does not bypass independent fan activation");

  await expireQuestion(
    fanA,
    previewQuestionId
  );

  const expiredPreview =
    await readPreview();

  assertHidden(expiredPreview);

  assert.equal(
    expiredPreview.sessionStatus,
    "EXPIRED"
  );

  pass("Expired preview activity retains question protection");


  console.log(
    "\n===== REAL PHOTO API AND MANIFEST SAFETY ====="
  );

  const {
    createTriviaPreviewFingerprint,
  } = await import(
    "../../src/lib/trivia/ai/image-preview-fingerprint.ts"
  );

  const photoQuestion = {
    ...previewFixture.originalQuestion,

    question:
      `${marker}: Which competition featured Lionel Messi ` +
      "and Cristiano Ronaldo during their careers?",

    optionA: "Champions League",
    optionB: "Asian Cup",
    optionC: "Gold Cup",
    optionD: "Copa Libertadores",

    correctOption: "A",
    topic: "Football careers",

    imageSelection: {
      mode: "COMPARISON",
      subjects: [
        {
          type: "PLAYER",
          name: "Lionel Messi",
        },
        {
          type: "PLAYER",
          name: "Cristiano Ronaldo",
        },
      ],
    },
  };

  const photoProvenance =
    photoQuestion.imageSelection.subjects.map(
      (subject, index) => ({
        sourceType: "REAL_IMAGE",
        provider: "WIKIMEDIA_COMMONS",
        subjectName: subject.name,
        subjectType: subject.type,

        imageUrl:
          `https://upload.wikimedia.org/test/photo-${index}.jpg`,

        sourceUrl:
          `https://commons.wikimedia.org/wiki/File:Photo-${index}.jpg`,

        title: subject.name + " photograph",
        author: "Fixture photographer " + index,
        license: "CC BY 4.0",

        licenseUrl:
          "https://creativecommons.org/licenses/by/4.0/",

        attribution: "Fixture credit " + index,
        mimeType: "image/jpeg",
      })
    );

  const photoImage = {
    ...previewFixture.image,

    sourceType: "REAL_IMAGE",
    generationModel: "wikimedia-commons",
    provenance: photoProvenance,

    previewQuestionFingerprint:
      createTriviaPreviewFingerprint(photoQuestion),

    previewImageSelection:
      photoQuestion.imageSelection,
  };

  const photoManifest = {
    questions: { "1": photoImage },
    cover: null,
  };

  async function writePhotoQuestion(question) {
    await query(`
      UPDATE public.trivia_questions
      SET question = $2,
          "optionA" = $3,
          "optionB" = $4,
          "optionC" = $5,
          "optionD" = $6,
          "correctOption" = $7
      WHERE id = $1
    `, [
      previewQuestionId,
      question.question,
      question.optionA,
      question.optionB,
      question.optionC,
      question.optionD,
      question.correctOption,
    ]);

    await query(`
      UPDATE public.trivia_generation_jobs
      SET "generatedContent" = $2
      WHERE id = $1
    `, [
      previewFixture.jobId,
      JSON.stringify({
        ...previewFixture.generatedContent,
        questions: [question],
      }),
    ]);
  }

  const previousPublicationFlag =
    process.env.AI_TRIVIA_REAL_IMAGE_PUBLICATION_ENABLED;

  try {
    // Permit reading synthetic published photo metadata.
    // Generation, external fetch and uploads remain disabled.

    process.env.AI_TRIVIA_REAL_IMAGE_PUBLICATION_ENABLED =
      "true";

    await writePhotoQuestion(photoQuestion);

    await replaceManifest(photoManifest);

    const hiddenPhoto = await readPreview(fanB);

    assertHidden(hiddenPhoto);

    assert.equal(
      hiddenPhoto.previewImageUrl,
      photoImage.imageUrl
    );

    const credit =
      hiddenPhoto.previewImageAttribution;

    assert.ok(credit);

    assert.equal(
      credit.author,
      photoProvenance[0].author
    );

    assert.equal(
      credit.additionalCredits?.length,
      1
    );

    assert.equal(
      credit.additionalCredits[0].author,
      photoProvenance[1].author
    );

    pass("Licensed composition preview delivers both photograph credits");

    const guestPhoto = await readPreview(null);

    assertRevealed(guestPhoto);

    assert.equal(
      guestPhoto.pointsReward,
      null
    );

    assert.equal(
      guestPhoto.imageUrl,
      photoImage.imageUrl
    );

    assert.deepEqual(
      guestPhoto.imageAttribution,
      credit
    );

    pass("Guest photograph delivery preserves credits and hides rewards");

    async function assertSuppressedPhoto() {
      const guest = await readPreview(null);

      assert.equal(guest.contentRevealed, true);
      assert.ok(guest.question.includes(marker));
      assert.equal(guest.options.length, 4);
      assert.equal(guest.pointsReward, null);

      assert.equal(guest.imageUrl, null);
      assert.equal(guest.imageAttribution, null);
      assert.equal(guest.previewImageUrl, null);
      assert.equal(guest.previewImageAttribution, null);

      const fan = await readPreview(fanB);

      assertHidden(fan);
      assert.equal(fan.previewImageUrl, null);
      assert.equal(fan.previewImageAttribution, null);
    }

    for (const [label, mutate] of [
      ["missing credits", image => {
        image.provenance = null;
      }],

      ["incomplete composition credits", image => {
        image.provenance[1].author = "";
      }],

      ["unsupported license", image => {
        image.provenance[1].license = "Unknown";
      }],

      ["duplicate photograph source", image => {
        image.provenance[1].sourceUrl =
          image.provenance[0].sourceUrl;
      }],

      ["unverified photograph", image => {
        image.verified = false;
      }],

      ["unmatched photograph URL", image => {
        image.imageUrl =
          "https://example.invalid/unmatched.webp";
      }],
    ]) {
      const invalidManifest =
        structuredClone(photoManifest);

      mutate(invalidManifest.questions["1"]);

      await replaceManifest(invalidManifest);

      await assertSuppressedPhoto();

      pass(`Invalid published image suppressed: ${label}`);
    }

    for (const [label, rawManifest] of [
      ["missing manifest", null],
      ["malformed JSON", "{invalid-json"],
      ["null manifest", "null"],
      ["array manifest", "[]"],
      ["missing question images", "{}"],
      ["invalid question image collection",
        '{"questions":[]}'],
    ]) {
      await query(`
        UPDATE public.trivia_generation_jobs
        SET "imageManifest" = $2
        WHERE id = $1
      `, [
        previewFixture.jobId,
        rawManifest,
      ]);

      await assertSuppressedPhoto();

      pass(`Invalid manifest suppressed: ${label}`);
    }

    await replaceManifest(photoManifest);

    const restoredPhoto = await readPreview(null);

    assert.equal(
      restoredPhoto.imageUrl,
      photoImage.imageUrl
    );

    assert.deepEqual(
      restoredPhoto.imageAttribution,
      credit
    );

    pass("Restoring valid photograph metadata restores image and credits");

  } finally {
    if (previousPublicationFlag === undefined) {
      delete process.env.AI_TRIVIA_REAL_IMAGE_PUBLICATION_ENABLED;
    } else {
      process.env.AI_TRIVIA_REAL_IMAGE_PUBLICATION_ENABLED =
        previousPublicationFlag;
    }

    await writePhotoQuestion(
      previewFixture.originalQuestion
    );

    await replaceManifest(
      previewFixture.manifest
    );
  }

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


  console.log(
    "\n===== MULTIPLE QUESTION IMAGE ACCEPTANCE ====="
  );

  const quizImageJob = await query(`
    SELECT j.id, j."imageManifest"
    FROM public.trivia_generation_jobs j
    INNER JOIN public.trivia_automation_publications p
      ON p."jobId" = j.id
    WHERE p."quizId" = $1
  `, [standard.quizId]);

  assert.equal(quizImageJob.rowCount, 1);

  const quizImageJobId =
    quizImageJob.rows[0].id;

  const originalQuizManifest = JSON.parse(
    quizImageJob.rows[0].imageManifest
  );

  const firstQuizQuestionId =
    standard.questions[0];

  const originalQuizImage =
    originalQuizManifest.questions["1"];

  assert.ok(originalQuizImage);

  const coverUrl =
    "https://www.sportyfanz.com/uploads/sportyfanz/trivia/" +
    randomUUID() + ".webp";

  const originalCover = await query(`
    SELECT "coverImageUrl"
    FROM public.trivia_quizzes
    WHERE id = $1
  `, [standard.quizId]);

  const quizPhoto = {
    ...originalQuizImage,
    sourceType: "REAL_IMAGE",
    provenance: photoProvenance,
    generationModel: "wikimedia-commons",
  };

  const validQuizManifest =
    structuredClone(originalQuizManifest);

  validQuizManifest.questions["1"] = quizPhoto;

  validQuizManifest.cover = {
    ...originalQuizImage,
    imageUrl: coverUrl,
    sourceType: "INTERNAL_GRAPHIC",
    provenance: null,
  };

  async function saveQuizManifest(manifest) {
    await query(`
      UPDATE public.trivia_generation_jobs
      SET "imageManifest" = $2
      WHERE id = $1
    `, [
      quizImageJobId,
      JSON.stringify(manifest),
    ]);
  }

  async function readImageQuiz() {
    return readQuiz(fanA, standard.quizId);
  }

  async function readImageCard() {
    const catalogue = await readCatalogue(fanA);

    const card = catalogue.quizzes.find(
      item => item.id === standard.quizId
    );

    assert.ok(card);

    return card;
  }

  async function assertQuizPhotoSuppressed() {
    const detail = await readImageQuiz();

    const question = findQuestion(
      detail,
      firstQuizQuestionId
    );

    assert.equal(question.contentRevealed, true);
    assert.ok(question.question.includes(marker));
    assert.equal(question.options.length, 4);

    assert.equal(question.imageUrl, null);
    assert.equal(question.imageAttribution, null);

    assertNoAnswerLeak(question);

    assert.equal(detail.progress.earnedPoints, 3);
  }

  try {
    await query(`
      UPDATE public.trivia_quizzes
      SET "coverImageUrl" = $2
      WHERE id = $1
    `, [standard.quizId, coverUrl]);

    await saveQuizManifest(validQuizManifest);

    const validDetail = await readImageQuiz();

    const validQuestion = findQuestion(
      validDetail,
      firstQuizQuestionId
    );

    assertRevealed(validQuestion);

    assert.equal(
      validQuestion.imageUrl,
      quizPhoto.imageUrl
    );

    assert.equal(
      validQuestion.imageAttribution.author,
      photoProvenance[0].author
    );

    assert.equal(
      validQuestion.imageAttribution.additionalCredits.length,
      1
    );

    assert.equal(
      validQuestion.imageAttribution.additionalCredits[0].author,
      photoProvenance[1].author
    );

    pass("Standard multiple-question image delivers complete credits");

    assert.equal(
      validDetail.quiz.coverImageUrl,
      coverUrl
    );

    assert.equal(
      (await readImageCard()).coverImageUrl,
      coverUrl
    );

    pass("Valid quiz cover delivered by catalogue and detail APIs");

    const invalidCredits =
      structuredClone(validQuizManifest);

    invalidCredits.questions["1"].provenance = null;

    await saveQuizManifest(invalidCredits);

    await assertQuizPhotoSuppressed();

    pass("Invalid multiple-question photograph credits suppress image");

    const invalidPosition =
      structuredClone(validQuizManifest);

    invalidPosition.questions["2"] =
      invalidPosition.questions["1"];

    delete invalidPosition.questions["1"];

    await saveQuizManifest(invalidPosition);

    await assertQuizPhotoSuppressed();

    pass("Incorrect multiple-question manifest position suppresses image");

    const invalidCover =
      structuredClone(validQuizManifest);

    invalidCover.cover.verified = false;

    await saveQuizManifest(invalidCover);

    assert.equal(
      (await readImageQuiz()).quiz.coverImageUrl,
      null
    );

    assert.equal(
      (await readImageCard()).coverImageUrl,
      null
    );

    pass("Unverified quiz cover suppressed by both APIs");

    await query(`
      UPDATE public.trivia_generation_jobs
      SET "imageManifest" = $2
      WHERE id = $1
    `, [quizImageJobId, "{invalid-json"]);

    await assertQuizPhotoSuppressed();

    assert.equal(
      (await readImageQuiz()).quiz.coverImageUrl,
      null
    );

    assert.equal(
      (await readImageCard()).coverImageUrl,
      null
    );

    pass("Malformed quiz manifest suppresses question images and covers");

    await saveQuizManifest(validQuizManifest);

    await query(`
      UPDATE public.trivia_question_verifications
      SET "questionId" = NULL
      WHERE "jobId" = $1
        AND "questionId" = $2
    `, [quizImageJobId, firstQuizQuestionId]);

    try {
      await assertQuizPhotoSuppressed();

      pass("Missing verification association suppresses automated image");

    } finally {
      await query(`
        UPDATE public.trivia_question_verifications
        SET "questionId" = $2
        WHERE "jobId" = $1
          AND "questionOrder" = 1
      `, [quizImageJobId, firstQuizQuestionId]);
    }

    const restoredDetail = await readImageQuiz();

    const restoredQuestion = findQuestion(
      restoredDetail,
      firstQuizQuestionId
    );

    assert.equal(
      restoredQuestion.imageUrl,
      quizPhoto.imageUrl
    );

    assert.deepEqual(
      restoredQuestion.imageAttribution,
      validQuestion.imageAttribution
    );

    assert.equal(
      restoredDetail.quiz.coverImageUrl,
      coverUrl
    );

    assert.equal(
      (await readImageCard()).coverImageUrl,
      coverUrl
    );

    pass("Restored quiz associations recover images and credits");

  } finally {
    await saveQuizManifest(originalQuizManifest);

    await query(`
      UPDATE public.trivia_quizzes
      SET "coverImageUrl" = $2
      WHERE id = $1
    `, [
      standard.quizId,
      originalCover.rows[0].coverImageUrl,
    ]);
  }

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
        DELETE FROM public.trivia_question_verifications
        WHERE "jobId" = ANY($1::integer[])
      `, [records.jobs]);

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
