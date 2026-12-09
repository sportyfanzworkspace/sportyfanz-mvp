export type PersonalisedQuestionState = {
  id: number;
  position: number;
  startedAt: string | null;
  expiresAt: string | null;
  answeredAt: string | null;
  isCorrect: boolean | null;
  pointsAwarded: number;
};

export function getPersonalisedProgression(
  questions: PersonalisedQuestionState[],
  now: number
) {
  if (!Number.isFinite(now)) {
    throw new Error("INVALID_TRIVIA_PROGRESSION_TIME");
  }

  const ordered = [...questions].sort(
    (a, b) => a.position - b.position
  );

  const progress = ordered.map(question => {
    const attempted = question.answeredAt !== null;

    const timedOut =
      !attempted &&
      question.expiresAt !== null &&
      new Date(question.expiresAt).getTime() <= now;

    return {
      questionId: question.id,
      position: question.position,
      attempted,
      timedOut,
      resolved: attempted || timedOut,
      isCorrect: attempted && question.isCorrect === true,
      pointsAwarded: question.pointsAwarded,
    };
  });

  const next = progress.find(
    question => !question.resolved
  ) ?? null;

  const answeredCount = progress.filter(
    question => question.attempted
  ).length;

  const correctAnswers = progress.filter(
    question => question.isCorrect
  ).length;

  const timedOutCount = progress.filter(
    question => question.timedOut
  ).length;

  const resolvedCount = answeredCount + timedOutCount;

  return {
    questions: progress,
    nextQuestionId: next?.questionId ?? null,
    nextQuestionPosition: next?.position ?? null,
    totalQuestions: progress.length,
    answeredCount,
    correctAnswers,
    incorrectAnswers: answeredCount - correctAnswers,
    timedOutCount,
    resolvedCount,
    earnedPoints: progress.reduce(
      (total, question) => total + question.pointsAwarded,
      0
    ),
    isCompleted:
      progress.length > 0 &&
      resolvedCount === progress.length,
  };
}
