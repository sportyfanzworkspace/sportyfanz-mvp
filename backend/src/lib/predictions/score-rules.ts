/**
 * Technical score validation limits.
 * These are not official sporting score limits.
 */

export const PREDICTION_SCORE_LIMITS = {
  football: 20,
  basketball: 300,
  baseball: 100,
  rugby: 200,
  hockey: 50,
  handball: 100,
  "american-football": 150,
} as const;

export type PredictionScoreSport =
  keyof typeof PREDICTION_SCORE_LIMITS;

export function normalizePredictionSport(
  sport: string | null | undefined
): string {
  return (sport ?? "")
    .trim()
    .toLowerCase()
    .replace(/[_\\s]+/g, "-");
}

export function getPredictionScoreLimit(
  sport: string | null | undefined
): number {
  const normalized = normalizePredictionSport(sport);

  if (
    Object.prototype.hasOwnProperty.call(
      PREDICTION_SCORE_LIMITS,
      normalized
    )
  ) {
    return PREDICTION_SCORE_LIMITS[
      normalized as PredictionScoreSport
    ];
  }

  // Preserve existing validation for sports
  // whose scoring format has not been approved.
  return 20;
}

export function hasConfiguredScoreRules(
  sport: string | null | undefined
): boolean {
  return Object.prototype.hasOwnProperty.call(
    PREDICTION_SCORE_LIMITS,
    normalizePredictionSport(sport)
  );
}

export function isValidPredictionScore(
  value: unknown,
  sport: string | null | undefined
): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= getPredictionScoreLimit(sport)
  );
}
