import {
  PREDICTION_AUTOMATION_POLICY,
} from "./config";

export function rotatePredictionCompetitions<T>(
  competitions: readonly T[],
  now = Date.now()
): T[] {
  if (
    !Number.isFinite(now) ||
    now < 0
  ) {
    throw new Error(
      "Invalid competition rotation time."
    );
  }

  if (competitions.length === 0) {
    return [];
  }

  const interval =
    PREDICTION_AUTOMATION_POLICY
      .upcomingFixtureCacheMs;

  const slot = Math.floor(now / interval);

  const offset =
    slot % competitions.length;

  return [
    ...competitions.slice(offset),
    ...competitions.slice(0, offset),
  ];
}
