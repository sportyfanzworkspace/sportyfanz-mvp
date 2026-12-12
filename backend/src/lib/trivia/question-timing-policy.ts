/**
 * Individual question timing policy.
 *
 * Quiz questions use their own server-controlled
 * countdown rather than a shared quiz countdown.
 */

export const TRIVIA_QUESTION_SECONDS = 30;

export function getQuizQuestionDurationSeconds(): number {
  return TRIVIA_QUESTION_SECONDS;
}

export function getQuizMaximumAnsweringSeconds(
  questionCount: number
): number {
  if (
    !Number.isSafeInteger(questionCount) ||
    questionCount < 1
  ) {
    throw new Error("INVALID_TRIVIA_QUESTION_COUNT");
  }

  return questionCount * TRIVIA_QUESTION_SECONDS;
}

export function isTriviaQuestionResolved(
  attempted: boolean,
  session: {
    expiresAt: string;
  } | null,
  now: number
): boolean {
  if (attempted) {
    return true;
  }

  if (!session || !Number.isFinite(now)) {
    return false;
  }

  const expiresAt = Date.parse(session.expiresAt);

  return (
    Number.isFinite(expiresAt) &&
    expiresAt <= now
  );
}
