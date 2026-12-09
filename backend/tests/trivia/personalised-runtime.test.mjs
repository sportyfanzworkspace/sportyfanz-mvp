import assert from "node:assert/strict";

import {
  createPersonalisedFixtures,
} from "./personalised-runtime-fixtures.mjs";

const {
  ensurePersonalisedTriviaAssignment,
} = await import(
  "../../src/lib/trivia/personalised-assignment-service.ts"
);

const {
  personalisedParticipation,
} = await import(
  "../../src/lib/trivia/personalised-participation-service.ts"
);

const {
  activateQuizQuestion,
} = await import(
  "../../src/lib/trivia/quiz-question-session.ts"
);

const {
  getDiscoveryPool,
} = await import(
  "../../src/lib/discovery/sync/database.ts"
);

const f = createPersonalisedFixtures();

let passed = 0;

function pass(message) {
  console.log(`PASS ${++passed}: ${message}`);
}

function participate(
  userId,
  quizId,
  action,
  questionId,
  selectedOption
) {
  return personalisedParticipation({
    userId,
    quizId,
    action,
    questionId,
    selectedOption,
  });
}

try {
  const inventory = await f.query(`
    SELECT COUNT(*)::integer AS total
    FROM public.trivia_question_bank
  `);

  assert.equal(
    inventory.rows[0].total,
    0,
    "Test question bank must be empty before fixture creation"
  );

  pass("Empty isolated test bank confirmed");

  const fanA = await f.createFan("fan-a");
  const fanB = await f.createFan("fan-b");
  const fanC = await f.createFan("fan-c");

  const quizzes = [];

  for (let index = 1; index <= 4; index++) {
    const quiz = await f.createQuiz(
      `quiz-${index}`
    );

    quizzes.push(quiz);

    for (let position = 1; position <= 5; position++) {
      await f.createVerifiedQuestion(
        quiz.quizId,
        quiz.jobId,
        position
      );
    }
  }

  const bank = await f.query(`
    SELECT COUNT(*)::integer AS total
    FROM public.trivia_question_bank
  `);

  assert.equal(bank.rows[0].total, 20);

  pass("Twenty verified test questions registered");

  const quizId = quizzes[0].quizId;

  const concurrent = await Promise.all([
    ensurePersonalisedTriviaAssignment(fanA, quizId),
    ensurePersonalisedTriviaAssignment(fanA, quizId),
  ]);

  assert.equal(concurrent[0].mode, "PERSONALISED");
  assert.equal(concurrent[1].mode, "PERSONALISED");

  assert.equal(
    concurrent[0].assignment.id,
    concurrent[1].assignment.id
  );

  assert.equal(
    concurrent.filter(item => !item.alreadyAssigned).length,
    1
  );

  const assignment = concurrent[0].assignment;

  pass("Concurrent requests create only one assignment");

  const questions = await f.assignedQuestions(
    assignment.id
  );

  assert.equal(questions.length, 5);

  assert.equal(
    new Set(questions.map(q => q.questionId)).size,
    5
  );

  assert.deepEqual(
    questions.map(q => q.position),
    [1, 2, 3, 4, 5]
  );

  pass("Five unique questions assigned in sequence");

  const reopened =
    await ensurePersonalisedTriviaAssignment(
      fanA,
      quizId
    );

  assert.equal(reopened.alreadyAssigned, true);
  assert.equal(reopened.assignment.id, assignment.id);

  assert.deepEqual(
    await f.assignedQuestions(assignment.id),
    questions
  );

  pass("Reopening preserves assigned questions and options");

  const other =
    await ensurePersonalisedTriviaAssignment(
      fanB,
      quizId
    );

  assert.equal(other.mode, "PERSONALISED");

  assert.notEqual(
    other.assignment.id,
    assignment.id
  );

  pass("Different fans receive independent assignments");

  await assert.rejects(
    participate(
      fanB,
      quizId,
      "ACTIVATE",
      questions[0].id
    ),
    /QUESTION_NOT_AVAILABLE/
  );

  pass("Cross-account question activation rejected");

  await assert.rejects(
    participate(
      fanB,
      quizId,
      "RECOVER",
      questions[0].id
    ),
    /QUESTION_NOT_AVAILABLE/
  );

  pass("Cross-account answer recovery rejected");

  const initial = await participate(
    fanA,
    quizId,
    "READ"
  );

  assert.equal(initial.progress.nextQuestionId, questions[0].id);

  for (const question of initial.questions) {
    assert.equal(question.revealed, false);
    assert.equal(question.question, null);
    assert.equal(question.optionA, null);
    assert.equal(question.optionB, null);
    assert.equal(question.optionC, null);
    assert.equal(question.optionD, null);
    assert.equal(question.startedAt, null);
    assert.equal(question.expiresAt, null);
    assert.equal("correctOption" in question, false);
    assert.equal("explanation" in question, false);
  }

  pass("Unrevealed question content and answers protected");

  await assert.rejects(
    participate(
      fanA,
      quizId,
      "ANSWER",
      questions[0].id,
      questions[0].correctOption
    ),
    /TRIVIA_SESSION_REQUIRED/
  );

  pass("Answer before activation rejected");

  await assert.rejects(
    participate(
      fanA,
      quizId,
      "ACTIVATE",
      questions[1].id
    ),
    /TRIVIA_QUESTION_OUT_OF_SEQUENCE/
  );

  pass("Out-of-sequence activation rejected");

  await assert.rejects(
    activateQuizQuestion(
      fanA,
      quizId,
      questions[0].questionId
    ),
    /PERSONALISED_TRIVIA_REQUIRED/
  );

  pass("Standard participation bypass rejected");

  const activated = await participate(
    fanA,
    quizId,
    "ACTIVATE",
    questions[0].id
  );

  const first = activated.questions[0];

  assert.equal(first.revealed, true);
  assert.ok(first.question);

  assert.equal(
    Date.parse(first.expiresAt) -
    Date.parse(first.startedAt),
    30000
  );

  assert.equal("correctOption" in first, false);

  assert.ok(
    activated.questions.slice(1).every(
      q => !q.revealed && q.question === null
    )
  );

  pass("Activation reveals only the current question");

  const repeated = await participate(
    fanA,
    quizId,
    "ACTIVATE",
    questions[0].id
  );

  assert.equal(
    repeated.questions[0].startedAt,
    first.startedAt
  );

  assert.equal(
    repeated.questions[0].expiresAt,
    first.expiresAt
  );

  pass("Repeated activation cannot restart countdown");

  const submissions = await Promise.allSettled([
    participate(
      fanA,
      quizId,
      "ANSWER",
      questions[0].id,
      questions[0].correctOption
    ),
    participate(
      fanA,
      quizId,
      "ANSWER",
      questions[0].id,
      questions[0].correctOption
    ),
  ]);

  const accepted = submissions.filter(
    item => item.status === "fulfilled"
  );

  const rejected = submissions.filter(
    item => item.status === "rejected"
  );

  assert.equal(accepted.length, 1);
  assert.equal(rejected.length, 1);

  assert.match(
    rejected[0].reason.message,
    /ALREADY_ATTEMPTED/
  );

  assert.equal(
    accepted[0].value.pointsAwarded,
    3
  );

  const afterFirst = await f.snapshot(fanA);

  assert.equal(afterFirst.profile.currentPoints, 103);
  assert.equal(afterFirst.profile.totalPoints, 103);
  assert.equal(afterFirst.transactions.length, 1);

  pass("Concurrent duplicate answers award points only once");

  const recovered = await participate(
    fanA,
    quizId,
    "RECOVER",
    questions[0].id
  );

  assert.equal(recovered.recovered, true);
  assert.equal(recovered.pointsAwarded, 3);

  assert.deepEqual(
    await f.snapshot(fanA),
    afterFirst
  );

  pass("Answer recovery does not award additional points");

  const expectedRewards = [3, 4, 3, 4];

  for (let index = 1; index < questions.length; index++) {
    const question = questions[index];

    await participate(
      fanA,
      quizId,
      "ACTIVATE",
      question.id
    );

    const answer = await participate(
      fanA,
      quizId,
      "ANSWER",
      question.id,
      question.correctOption
    );

    assert.equal(answer.isCorrect, true);

    assert.equal(
      answer.pointsAwarded,
      expectedRewards[index - 1]
    );
  }

  const completed = await participate(
    fanA,
    quizId,
    "READ"
  );

  assert.equal(completed.progress.isCompleted, true);
  assert.equal(completed.progress.correctAnswers, 5);
  assert.equal(completed.progress.earnedPoints, 17);
  assert.equal(completed.progress.nextQuestionId, null);

  pass("Perfect quiz awards exactly seventeen Fan Points");

  const final = await f.snapshot(fanA);

  assert.equal(final.profile.currentPoints, 117);
  assert.equal(final.profile.totalPoints, 117);
  assert.equal(final.transactions.length, 5);

  assert.deepEqual(
    final.transactions.map(item => item.points),
    [3, 3, 4, 3, 4]
  );

  assert.equal(
    new Set(
      final.transactions.map(item => item.referenceId)
    ).size,
    5
  );

  assert.ok(
    final.transactions.every(
      item => item.referenceType === "TRIVIA_ATTEMPT"
    )
  );

  pass("Fan balances and transaction ledger reconcile");

  const secondQuizId = quizzes[1].quizId;

  const second =
    await ensurePersonalisedTriviaAssignment(
      fanA,
      secondQuizId
    );

  assert.equal(second.mode, "PERSONALISED");

  const secondQuestions = await f.assignedQuestions(
    second.assignment.id
  );

  const previousIds = new Set(
    questions.map(q => q.questionId)
  );

  assert.ok(
    secondQuestions.every(
      q => !previousIds.has(q.questionId)
    )
  );

  pass("Successive quiz excludes previously assigned questions");

  const otherQuestions = await f.assignedQuestions(
    other.assignment.id
  );

  const wrong = ["A", "B", "C", "D"].find(
    option => option !== otherQuestions[0].correctOption
  );

  await participate(
    fanB,
    quizId,
    "ACTIVATE",
    otherQuestions[0].id
  );

  const incorrect = await participate(
    fanB,
    quizId,
    "ANSWER",
    otherQuestions[0].id,
    wrong
  );

  assert.equal(incorrect.isCorrect, false);
  assert.equal(incorrect.pointsAwarded, 0);

  const otherBalance = await f.snapshot(fanB);

  assert.equal(otherBalance.profile.currentPoints, 100);
  assert.equal(otherBalance.transactions.length, 0);

  pass("Incorrect answer earns no Fan Points");

  const expiring = otherQuestions[1];

  await participate(
    fanB,
    quizId,
    "ACTIVATE",
    expiring.id
  );

  const expired = await f.query(`
    UPDATE public.trivia_quiz_assignment_questions
    SET
      "startedAt" = NOW() - INTERVAL '31 seconds',
      "expiresAt" = NOW() - INTERVAL '1 second'
    WHERE id = $1
      AND "assignmentId" = $2
      AND "answeredAt" IS NULL
  `, [
    expiring.id,
    other.assignment.id,
  ]);

  assert.equal(expired.rowCount, 1);

  await assert.rejects(
    participate(
      fanB,
      quizId,
      "ANSWER",
      expiring.id,
      expiring.correctOption
    ),
    /TRIVIA_SESSION_EXPIRED/
  );

  assert.deepEqual(
    await f.snapshot(fanB),
    otherBalance
  );

  pass("Expired answer rejected without reward");

  const advanced = await participate(
    fanB,
    quizId,
    "READ"
  );

  assert.equal(advanced.progress.timedOutCount, 1);

  assert.equal(
    advanced.progress.nextQuestionId,
    otherQuestions[2].id
  );

  pass("Timeout advances to next unresolved question");

  await assert.rejects(
    participate(
      fanC,
      quizId,
      "READ"
    ),
    /QUIZ_NOT_AVAILABLE/
  );

  pass("Fan without assignment cannot read another assignment");

  console.log(
    `===== ${passed} PERSONALISED RUNTIME CHECKS PASSED =====`
  );

} finally {
  try {
    await f.cleanup();
  } finally {
    await getDiscoveryPool().end();
  }
}
