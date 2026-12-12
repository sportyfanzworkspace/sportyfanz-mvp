import assert from "node:assert/strict";

import {
  getPersonalisedProgression,
} from "../../src/lib/trivia/personalised-progression.ts";

const now = Date.parse("2026-12-09T12:00:00Z");

const iso = offset =>
  new Date(now + offset).toISOString();

function question(id, overrides = {}) {
  return {
    id,
    position: id,
    startedAt: null,
    expiresAt: null,
    answeredAt: null,
    isCorrect: null,
    pointsAwarded: 0,
    ...overrides,
  };
}

function correct(id, points = 4) {
  return question(id, {
    startedAt: iso(-20000),
    expiresAt: iso(10000),
    answeredAt: iso(-1000),
    isCorrect: true,
    pointsAwarded: points,
  });
}

function incorrect(id) {
  return question(id, {
    startedAt: iso(-20000),
    expiresAt: iso(10000),
    answeredAt: iso(-1000),
    isCorrect: false,
  });
}

function expired(id) {
  return question(id, {
    startedAt: iso(-30000),
    expiresAt: iso(0),
  });
}

let passed = 0;
let failed = 0;

function check(name, operation) {
  try {
    operation();
    console.log(`PASS ${++passed}: ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL: ${name}`);
    console.error(error);
  }
}

check("New assignment starts at question one", () => {
  const result = getPersonalisedProgression(
    [question(1), question(2)],
    now
  );

  assert.equal(result.nextQuestionId, 1);
  assert.equal(result.resolvedCount, 0);
  assert.equal(result.isCompleted, false);
});

check("Questions ordered by assigned position", () => {
  const result = getPersonalisedProgression(
    [question(3), question(1), question(2)],
    now
  );

  assert.deepEqual(
    result.questions.map(q => q.questionId),
    [1, 2, 3]
  );
});

check("Active question remains unresolved", () => {
  const result = getPersonalisedProgression([
    question(1, {
      startedAt: iso(-10000),
      expiresAt: iso(20000),
    }),
    question(2),
  ], now);

  assert.equal(result.nextQuestionId, 1);
  assert.equal(result.timedOutCount, 0);
});

check("Correct answer advances progression", () => {
  const result = getPersonalisedProgression(
    [correct(1), question(2)],
    now
  );

  assert.equal(result.nextQuestionId, 2);
  assert.equal(result.correctAnswers, 1);
  assert.equal(result.earnedPoints, 4);
});

check("Incorrect answer advances without reward", () => {
  const result = getPersonalisedProgression(
    [incorrect(1), question(2)],
    now
  );

  assert.equal(result.nextQuestionId, 2);
  assert.equal(result.incorrectAnswers, 1);
  assert.equal(result.earnedPoints, 0);
});

check("Exact countdown expiry resolves question", () => {
  const result = getPersonalisedProgression(
    [expired(1), question(2)],
    now
  );

  assert.equal(result.timedOutCount, 1);
  assert.equal(result.nextQuestionId, 2);
  assert.equal(result.earnedPoints, 0);
});

check("One millisecond before expiry remains active", () => {
  const result = getPersonalisedProgression([
    question(1, {
      startedAt: iso(-29999),
      expiresAt: iso(1),
    }),
  ], now);

  assert.equal(result.timedOutCount, 0);
  assert.equal(result.nextQuestionId, 1);
});

check("Recorded answer remains resolved after expiry", () => {
  const result = getPersonalisedProgression(
    [correct(1)],
    now + 60000
  );

  assert.equal(result.correctAnswers, 1);
  assert.equal(result.timedOutCount, 0);
  assert.equal(result.earnedPoints, 4);
});

check("Mixed outcomes produce accurate final score", () => {
  const result = getPersonalisedProgression([
    correct(1, 4),
    incorrect(2),
    expired(3),
    correct(4, 4),
    incorrect(5),
  ], now);

  assert.equal(result.totalQuestions, 5);
  assert.equal(result.answeredCount, 4);
  assert.equal(result.correctAnswers, 2);
  assert.equal(result.incorrectAnswers, 2);
  assert.equal(result.timedOutCount, 1);
  assert.equal(result.resolvedCount, 5);
  assert.equal(result.earnedPoints, 8);
  assert.equal(result.isCompleted, true);
  assert.equal(result.nextQuestionId, null);
  assert.equal(result.nextQuestionPosition, null);
});

check("All timed-out questions complete the quiz", () => {
  const result = getPersonalisedProgression(
    [expired(1), expired(2)],
    now
  );

  assert.equal(result.isCompleted, true);
  assert.equal(result.earnedPoints, 0);
  assert.equal(result.answeredCount, 0);
});

check("Empty assignment is not completed", () => {
  const result = getPersonalisedProgression([], now);

  assert.equal(result.isCompleted, false);
  assert.equal(result.nextQuestionId, null);
});

check("Invalid progression time rejected", () => {
  assert.throws(
    () => getPersonalisedProgression([], NaN),
    /INVALID_TRIVIA_PROGRESSION_TIME/
  );
});

check("Original question order is not mutated", () => {
  const questions = [question(2), question(1)];

  getPersonalisedProgression(questions, now);

  assert.deepEqual(
    questions.map(q => q.id),
    [2, 1]
  );
});

check("Assigned identifiers remain independent", () => {
  const first = getPersonalisedProgression(
    [correct(1), question(2)],
    now
  );

  const second = getPersonalisedProgression(
    [question(1), question(2)],
    now
  );

  assert.equal(first.nextQuestionId, 2);
  assert.equal(second.nextQuestionId, 1);
  assert.equal(second.earnedPoints, 0);
});

console.log(
  `\\n===== ${passed}/${passed + failed} ` +
  "PERSONALISED PROGRESSION CHECKS PASSED ====="
);

if (failed > 0) {
  process.exitCode = 1;
}
