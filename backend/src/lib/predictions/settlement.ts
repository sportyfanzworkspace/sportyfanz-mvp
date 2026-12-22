import type {
  DbTransaction,
} from "@/lib/accounting/lock-fan-profile";

import {
  isValidPredictionScore,
} from "./score-rules";

export type PredictionSettlementInput =
  | {
      matchId: number;
      sportSlug: string;
      status: "FINISHED";
      homeScore: number;
      awayScore: number;
    }
  | {
      matchId: number;
      sportSlug: string;
      status: "CANCELLED";
    };

export type PredictionSettlementResult = {
  settled: number;
  correct: number;
  incorrect: number;
  cancelled: number;
  pointsAwarded: 0;
};

/**
 * The caller must hold the match row lock
 * within the same database transaction.
 *
 * Settlement never modifies Fan Points,
 * point transactions or progression balances.
 */
export async function settleMatchPredictions(
  tx: DbTransaction,
  input: PredictionSettlementInput
): Promise<PredictionSettlementResult> {
  if (
    !Number.isSafeInteger(input.matchId) ||
    input.matchId <= 0
  ) {
    throw new Error("INVALID_MATCH_ID");
  }

  if (input.status === "FINISHED") {
    if (
      !isValidPredictionScore(
        input.homeScore,
        input.sportSlug
      ) ||
      !isValidPredictionScore(
        input.awayScore,
        input.sportSlug
      )
    ) {
      throw new Error("FINAL_SCORE_REQUIRED");
    }
  }

  const result: PredictionSettlementResult = {
    settled: 0,
    correct: 0,
    incorrect: 0,
    cancelled: 0,
    pointsAwarded: 0,
  };

  const predictions =
    await tx.orm.public.Prediction
      .where({
        matchId: input.matchId,
        status: "OPEN",
      })
      .all();

  const resolvedAt = new Date().toISOString();

  for (const prediction of predictions) {
    const cancelled =
      input.status === "CANCELLED";

    const correct =
      input.status === "FINISHED" &&
      prediction.homeScore === input.homeScore &&
      prediction.awayScore === input.awayScore;

    const status = cancelled
      ? "CANCELLED"
      : correct
        ? "WON"
        : "LOST";

    const updated =
      await tx.orm.public.Prediction
        .where({
          id: prediction.id,
          status: "OPEN",
        })
        .update({
          status,
          resolvedAt,
        });

    if (!updated) continue;

    let title: string;
    let message: string;

    if (input.status === "CANCELLED") {
      result.cancelled++;

      title = "Prediction cancelled";

      message =
        "The match was cancelled. " +
        "Your original participation points are retained.";

    } else {
      result.settled++;

      if (correct) {
        result.correct++;

        title = "Correct prediction!";

        message =
          `Congratulations! Your exact-score prediction ` +
          `(${prediction.homeScore}-${prediction.awayScore}) ` +
          `was correct.`;

      } else {
        result.incorrect++;

        title = "Prediction result";

        message =
          `Your prediction ` +
          `(${prediction.homeScore}-${prediction.awayScore}) ` +
          `did not match the final score ` +
          `(${input.homeScore}-${input.awayScore}).`;
      }

      message +=
        " Your original participation points are retained.";
    }

    await tx.orm.public.Notification.create({
      userId: prediction.userId,
      type: "MATCH",
      title,
      message,
      link: "/app/participate",
    });
  }

  return result;
}
