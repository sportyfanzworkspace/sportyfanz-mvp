import assert from "node:assert/strict";

import {
  createAssignedQuestion,
  selectPersonalisedTriviaQuestions,
} from "../../src/lib/trivia/question-bank-selection.ts";

const now = Date.now();

const candidates = Array.from(
  { length: 30 },
  (_, index) => ({
    id: index + 1,
    questionId: index + 101,
    fingerprint: `fixture-${index}`,
    sport: index < 20 ? "FOOTBALL" : "BASKETBALL",
    difficulty: "EASY",
    topic: "Test fixture",
    question: `Fixture question ${index}`,
    optionA: "Correct answer",
    optionB: "Incorrect answer 1",
    optionC: "Incorrect answer 2",
    optionD: "Incorrect answer 3",
    correctOption: "A",
    explanation: "Fixture explanation",
    imageUrl: null,
    isActive: true,
    reusableUntil:
      new Date(now + 3600000).toISOString(),
  })
);

const base = {
  candidates,
  questionCount: 5,
  excludedQuestionIds: new Set(),
  excludedFingerprints: new Set(),
  allowedSports: ["FOOTBALL", "BASKETBALL"],
  allowedDifficulties: ["EASY"],
  now,
};

let passed = 0;

function check(name, operation) {
  operation();
  console.log(`PASS ${++passed}: ${name}`);
}

check("Exactly five questions selected", () => {
  assert.equal(
    selectPersonalisedTriviaQuestions(base).length,
    5
  );
});

check("No duplicate assigned questions", () => {
  const result =
    selectPersonalisedTriviaQuestions(base);

  assert.equal(
    new Set(result.map(q => q.questionId)).size,
    5
  );
});

check("Continuous question positions", () => {
  assert.deepEqual(
    selectPersonalisedTriviaQuestions(base)
      .map(q => q.position),
    [1, 2, 3, 4, 5]
  );
});

check("Previously encountered questions excluded", () => {
  const excluded = new Set(
    candidates.slice(0, 20).map(q => q.questionId)
  );

  const result = selectPersonalisedTriviaQuestions({
    ...base,
    excludedQuestionIds: excluded,
  });

  assert.ok(
    result.every(q => !excluded.has(q.questionId))
  );
});

check("Previously encountered fingerprints excluded", () => {
  const excluded = new Set(
    candidates.slice(0, 20).map(q => q.fingerprint)
  );

  const result = selectPersonalisedTriviaQuestions({
    ...base,
    excludedFingerprints: excluded,
  });

  assert.ok(
    result.every(q => q.bankQuestionId > 20)
  );
});

check("Expired questions excluded", () => {
  const result = selectPersonalisedTriviaQuestions({
    ...base,
    candidates: candidates.map((q, i) => ({
      ...q,
      reusableUntil: new Date(
        i < 20 ? now - 1000 : now + 3600000
      ).toISOString(),
    })),
  });

  assert.ok(
    result.every(q => q.bankQuestionId > 20)
  );
});

check("Inactive questions excluded", () => {
  const result = selectPersonalisedTriviaQuestions({
    ...base,
    candidates: candidates.map((q, i) => ({
      ...q,
      isActive: i >= 20,
    })),
  });

  assert.ok(
    result.every(q => q.bankQuestionId > 20)
  );
});

check("Sport restrictions respected", () => {
  const result = selectPersonalisedTriviaQuestions({
    ...base,
    allowedSports: ["BASKETBALL"],
  });

  assert.ok(
    result.every(q => q.bankQuestionId > 20)
  );
});

check("Difficulty restrictions respected", () => {
  assert.throws(
    () => selectPersonalisedTriviaQuestions({
      ...base,
      allowedDifficulties: ["HARD"],
    }),
    /INSUFFICIENT_FRESH_TRIVIA_QUESTIONS/
  );
});

check("Football priority when available", () => {
  for (let i = 0; i < 50; i++) {
    const result =
      selectPersonalisedTriviaQuestions(base);

    assert.ok(
      result.some(q => q.bankQuestionId <= 20)
    );
  }
});

check("Correct answer survives option shuffling", () => {
  for (let i = 0; i < 100; i++) {
    const assigned =
      createAssignedQuestion(candidates[0], 1);

    assert.equal(
      assigned[`option${assigned.correctOption}`],
      "Correct answer"
    );

    assert.equal(
      new Set([
        assigned.optionA,
        assigned.optionB,
        assigned.optionC,
        assigned.optionD,
      ]).size,
      4
    );
  }
});

check("Invalid correct option rejected", () => {
  assert.throws(
    () => createAssignedQuestion({
      ...candidates[0],
      correctOption: "E",
    }, 1),
    /INVALID_TRIVIA_BANK_CORRECT_OPTION/
  );
});

check("Duplicate answer options rejected", () => {
  assert.throws(
    () => createAssignedQuestion({
      ...candidates[0],
      optionB: candidates[0].optionA,
    }, 1),
    /INVALID_TRIVIA_BANK_OPTIONS/
  );
});

check("Insufficient bank inventory fails safely", () => {
  assert.throws(
    () => selectPersonalisedTriviaQuestions({
      ...base,
      candidates: candidates.slice(0, 4),
    }),
    /INSUFFICIENT_FRESH_TRIVIA_QUESTIONS/
  );
});

check("Duplicate bank entries cannot fill a quiz", () => {
  assert.throws(
    () => selectPersonalisedTriviaQuestions({
      ...base,
      candidates: Array(10).fill(candidates[0]),
    }),
    /INSUFFICIENT_FRESH_TRIVIA_QUESTIONS/
  );
});

console.log(
  `\n===== ${passed}/15 SELECTION CHECKS PASSED =====`
);

assert.equal(passed, 15);
