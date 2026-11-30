export type TriviaQuizRewardInput = {
  totalQuestions: number;
  correctAnswers: number;
  maximumReward: number;
  previouslyAwarded: number;
};

export function calculateTriviaQuizReward(
  input: TriviaQuizRewardInput
) {
  const {
    totalQuestions,
    correctAnswers,
    maximumReward,
    previouslyAwarded,
  } = input;

  if (
    !Number.isSafeInteger(totalQuestions) ||
    totalQuestions < 2 ||
    totalQuestions > 20 ||
    !Number.isSafeInteger(correctAnswers) ||
    correctAnswers < 0 ||
    correctAnswers > totalQuestions ||
    !Number.isSafeInteger(maximumReward) ||
    maximumReward < 0 ||
    maximumReward > 100 ||
    !Number.isSafeInteger(previouslyAwarded) ||
    previouslyAwarded < 0 ||
    previouslyAwarded > maximumReward
  ) {
    throw new Error(
      "INVALID_TRIVIA_REWARD_INPUT"
    );
  }

  const earnedReward = Math.floor(
    (correctAnswers * maximumReward) /
      totalQuestions
  );

  if (previouslyAwarded > earnedReward) {
    throw new Error(
      "INCONSISTENT_TRIVIA_REWARD_HISTORY"
    );
  }

  const additionalReward =
    earnedReward - previouslyAwarded;

  return {
    totalQuestions,
    correctAnswers,
    maximumReward,
    previouslyAwarded,
    earnedReward,
    additionalReward,
    remainingPossibleReward:
      maximumReward - earnedReward,
  };
}
