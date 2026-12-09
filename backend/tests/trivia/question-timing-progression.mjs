import assert from "node:assert/strict";

import {
  getQuizQuestionDurationSeconds,
  getQuizMaximumAnsweringSeconds,
  isTriviaQuestionResolved,
} from "../../src/lib/trivia/question-timing-policy.ts";

import {
  getQuizQuestionProgression,
} from "../../src/lib/trivia/quiz-question-progression.ts";

import {
  getQuizPublicationDeadline,
} from "../../src/lib/trivia/quiz-publication-deadline.ts";

const now = Date.parse("2026-12-09T10:00:00.000Z");

const iso = (offset) =>
  new Date(now + offset).toISOString();

const questions = Array.from(
  { length: 5 },
  (_, index) => ({
    id: index + 1,
    questionOrder: index + 1,
  })
);

const attempt = (
  questionId,
  isCorrect,
  pointsAwarded = 0
) => ({
  questionId,
  isCorrect,
  pointsAwarded,
});

const session = (
  questionId,
  offset,
  completedAt = null
) => ({
  questionId,
  expiresAt: iso(offset),
  completedAt,
});

const progress = (
  attempts = [],
  sessions = [],
  items = questions
) =>
  getQuizQuestionProgression(
    items,
    attempts,
    sessions,
    now
  );

let passed = 0;
let failed = 0;

function test(name, run) {
  try {
    run();
    passed += 1;
    console.log(`PASS: ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL: ${name}`);
    console.error(error);
  }
}

console.log("\n===== QUESTION TIMING POLICY =====");

test("Individual question duration is 30 seconds", () => {
  assert.equal(getQuizQuestionDurationSeconds(), 30);
});

test("Five questions provide 150 answering seconds", () => {
  assert.equal(getQuizMaximumAnsweringSeconds(5), 150);
});

test("Ten questions provide 300 answering seconds", () => {
  assert.equal(getQuizMaximumAnsweringSeconds(10), 300);
});

for (const count of [0, -1, 1.5, NaN, Infinity]) {
  test(`Invalid question count rejected: ${count}`, () => {
    assert.throws(() =>
      getQuizMaximumAnsweringSeconds(count)
    );
  });
}

test("Unstarted question remains unresolved", () => {
  assert.equal(
    isTriviaQuestionResolved(false, null, now),
    false
  );
});

test("Active unanswered question remains unresolved", () => {
  assert.equal(
    isTriviaQuestionResolved(
      false,
      session(1, 30000),
      now
    ),
    false
  );
});

test("Question resolves at exact expiry boundary", () => {
  assert.equal(
    isTriviaQuestionResolved(
      false,
      session(1, 0),
      now
    ),
    true
  );
});

test("Expired unanswered question is resolved", () => {
  assert.equal(
    isTriviaQuestionResolved(
      false,
      session(1, -1),
      now
    ),
    true
  );
});

test("Recorded attempt resolves question", () => {
  assert.equal(
    isTriviaQuestionResolved(true, null, now),
    true
  );
});

console.log("\n===== QUIZ QUESTION PROGRESSION =====");

test("New quiz begins at question one", () => {
  const result = progress();

  assert.equal(result.nextQuestionId, 1);
  assert.equal(result.nextQuestionPosition, 1);
  assert.equal(result.resolvedCount, 0);
  assert.equal(result.isCompleted, false);
});

test("Active question remains next until resolved", () => {
  const result = progress(
    [],
    [session(1, 15000)]
  );

  assert.equal(result.nextQuestionId, 1);
  assert.equal(result.timedOutCount, 0);
});

test("Correct answer advances to next question", () => {
  const result = progress([
    attempt(1, true, 1),
  ]);

  assert.equal(result.nextQuestionId, 2);
  assert.equal(result.correctAnswers, 1);
  assert.equal(result.earnedPoints, 1);
});

test("Incorrect answer advances without points", () => {
  const result = progress([
    attempt(1, false),
  ]);

  assert.equal(result.nextQuestionId, 2);
  assert.equal(result.incorrectAnswers, 1);
  assert.equal(result.earnedPoints, 0);
});

test("Timed-out question advances without points", () => {
  const result = progress(
    [],
    [session(1, -1)]
  );

  assert.equal(result.nextQuestionId, 2);
  assert.equal(result.timedOutCount, 1);
  assert.equal(result.answeredCount, 0);
  assert.equal(result.earnedPoints, 0);
});

test("Future attempt does not skip earlier unresolved question", () => {
  const result = progress([
    attempt(3, true, 1),
  ]);

  assert.equal(result.nextQuestionId, 1);
});

test("Question order is independent of input array order", () => {
  const result = progress(
    [],
    [],
    [...questions].reverse()
  );

  assert.equal(result.nextQuestionId, 1);
});

test("Recorded answer takes precedence over expired session", () => {
  const result = progress(
    [attempt(1, true, 1)],
    [session(1, -1)]
  );

  assert.equal(result.correctAnswers, 1);
  assert.equal(result.timedOutCount, 0);
  assert.equal(result.answeredCount, 1);
});

test("Mixed quiz produces accurate final score", () => {
  const result = progress(
    [
      attempt(1, true, 1),
      attempt(2, false),
      attempt(4, true, 1),
      attempt(5, true, 1),
    ],
    [session(3, -1)]
  );

  assert.equal(result.totalQuestions, 5);
  assert.equal(result.correctAnswers, 3);
  assert.equal(result.incorrectAnswers, 1);
  assert.equal(result.timedOutCount, 1);
  assert.equal(result.answeredCount, 4);
  assert.equal(result.resolvedCount, 5);
  assert.equal(result.earnedPoints, 3);
  assert.equal(result.isCompleted, true);
  assert.equal(result.nextQuestionId, null);
  assert.equal(result.nextQuestionPosition, null);
});

test("Perfect quiz completes with five earned points", () => {
  const result = progress(
    questions.map((question) =>
      attempt(question.id, true, 1)
    )
  );

  assert.equal(result.correctAnswers, 5);
  assert.equal(result.earnedPoints, 5);
  assert.equal(result.isCompleted, true);
});

test("All timed-out questions complete with zero points", () => {
  const result = progress(
    [],
    questions.map((question) =>
      session(question.id, -1)
    )
  );

  assert.equal(result.timedOutCount, 5);
  assert.equal(result.earnedPoints, 0);
  assert.equal(result.isCompleted, true);
});

test("Empty quiz is not considered completed", () => {
  const result = progress([], [], []);

  assert.equal(result.isCompleted, false);
  assert.equal(result.nextQuestionId, null);
});

test("Unrelated attempts do not affect quiz score", () => {
  const result = progress([
    attempt(999, true, 100),
  ]);

  assert.equal(result.earnedPoints, 0);
  assert.equal(result.answeredCount, 0);
});

console.log("\n===== PUBLICATION DEADLINE POLICY =====");

test("Manual quiz may have no publication deadline", () => {
  assert.equal(
    getQuizPublicationDeadline(null, null),
    null
  );
});

test("Parent deadline applies when question has none", () => {
  assert.equal(
    getQuizPublicationDeadline(iso(60000), null),
    iso(60000)
  );
});

test("Question deadline applies when parent has none", () => {
  assert.equal(
    getQuizPublicationDeadline(null, iso(60000)),
    iso(60000)
  );
});

test("Earlier parent deadline takes precedence", () => {
  assert.equal(
    getQuizPublicationDeadline(
      iso(10000),
      iso(60000)
    ),
    iso(10000)
  );
});

test("Earlier question deadline takes precedence", () => {
  assert.equal(
    getQuizPublicationDeadline(
      iso(60000),
      iso(10000)
    ),
    iso(10000)
  );
});

test("Invalid publication deadline fails closed", () => {
  assert.throws(() =>
    getQuizPublicationDeadline("invalid", null)
  );
});

console.log("\n===== TRIVIA TEST SUMMARY =====");
console.log(`Passed: ${passed}`);
console.log(`Failed: ${failed}`);
console.log(`Total: ${passed + failed}`);

if (failed > 0) {
  process.exitCode = 1;
}
