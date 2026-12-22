import {
  isTriviaQuestionResolved,
} from "./question-timing-policy";

type QuizQuestion = {
  id: number;
  questionOrder: number | null;
};

type QuestionAttempt = {
  questionId: number;
  isCorrect: boolean;
  pointsAwarded: number;
};

type QuestionSession = {
  questionId: number | null;
  expiresAt: string;
  completedAt: string | null;
};

export function getQuizQuestionProgression(
  questions: QuizQuestion[],
  attempts: QuestionAttempt[],
  sessions: QuestionSession[],
  now: number
) {
  if (!Number.isFinite(now)) {
    throw new Error("INVALID_TRIVIA_PROGRESSION_TIME");
  }

  const orderedQuestions = [...questions].sort(
    (a, b) =>
      (a.questionOrder ?? Number.MAX_SAFE_INTEGER) -
        (b.questionOrder ?? Number.MAX_SAFE_INTEGER) ||
      a.id - b.id
  );

  const attemptsByQuestion = new Map(
    attempts.map((attempt) => [
      attempt.questionId,
      attempt,
    ])
  );

  const sessionsByQuestion = new Map(
    sessions
      .filter((session) => session.questionId !== null)
      .map((session) => [
        session.questionId,
        session,
      ])
  );

  const progress = orderedQuestions.map(
    (question, index) => {
      const attempt =
        attemptsByQuestion.get(question.id) ?? null;

      const session =
        sessionsByQuestion.get(question.id) ?? null;

      const resolved = isTriviaQuestionResolved(
        attempt !== null,
        session,
        now
      );

      const timedOut =
        attempt === null && resolved;

      return {
        questionId: question.id,
        position: index + 1,
        attempted: attempt !== null,
        resolved,
        timedOut,
        isCorrect: attempt?.isCorrect ?? false,
        pointsAwarded: attempt?.pointsAwarded ?? 0,
        session,
      };
    }
  );

  const nextQuestion =
    progress.find((question) => !question.resolved) ??
    null;

  const answeredCount = progress.filter(
    (question) => question.attempted
  ).length;

  const correctAnswers = progress.filter(
    (question) =>
      question.attempted && question.isCorrect
  ).length;

  const timedOutCount = progress.filter(
    (question) => question.timedOut
  ).length;

  const resolvedCount = progress.filter(
    (question) => question.resolved
  ).length;

  const earnedPoints = progress.reduce(
    (total, question) =>
      total + question.pointsAwarded,
    0
  );

  return {
    questions: progress,
    nextQuestionId:
      nextQuestion?.questionId ?? null,
    nextQuestionPosition:
      nextQuestion?.position ?? null,
    totalQuestions: progress.length,
    answeredCount,
    correctAnswers,
    incorrectAnswers:
      answeredCount - correctAnswers,
    timedOutCount,
    resolvedCount,
    earnedPoints,
    isCompleted:
      progress.length > 0 &&
      resolvedCount === progress.length,
  };
}
