import type {
  PredictionFixtureStatus,
} from "./fixture-types";

const ALLOWED_TRANSITIONS:
  Record<string, readonly PredictionFixtureStatus[]> = {
    SCHEDULED: [
      "SCHEDULED",
      "LIVE",
      "HALF_TIME",
      "FINISHED",
      "POSTPONED",
      "CANCELLED",
    ],
    LIVE: [
      "LIVE",
      "HALF_TIME",
      "FINISHED",
      "POSTPONED",
      "CANCELLED",
    ],
    HALF_TIME: [
      "HALF_TIME",
      "LIVE",
      "FINISHED",
      "POSTPONED",
      "CANCELLED",
    ],
    POSTPONED: [
      "SCHEDULED",
      "LIVE",
      "HALF_TIME",
      "FINISHED",
      "POSTPONED",
      "CANCELLED",
    ],
    FINISHED: [],
    CANCELLED: [],
  };

export type ResultFreshnessInput = {
  currentStatus: string;
  nextStatus: PredictionFixtureStatus;
  previousObservedAt: string | null;
  incomingObservedAt: string;
  scheduledAt: string;
};

export type ResultFreshnessDecision =
  | { accepted: true }
  | { accepted: false; reason: string };

export function validateResultFreshness(
  input: ResultFreshnessInput,
  now = Date.now()
): ResultFreshnessDecision {
  const incoming =
    Date.parse(input.incomingObservedAt);

  if (
    !Number.isFinite(now) ||
    !Number.isFinite(incoming) ||
    incoming > now + 30000
  ) {
    return {
      accepted: false,
      reason: "INVALID_PROVIDER_OBSERVATION",
    };
  }

  // Result responses should be recent.
  if (now - incoming > 5 * 60 * 1000) {
    return {
      accepted: false,
      reason: "EXPIRED_PROVIDER_OBSERVATION",
    };
  }

  if (input.previousObservedAt !== null) {
    const previous =
      Date.parse(input.previousObservedAt);

    if (!Number.isFinite(previous)) {
      return {
        accepted: false,
        reason: "INVALID_STORED_OBSERVATION",
      };
    }

    if (incoming <= previous) {
      return {
        accepted: false,
        reason: "STALE_PROVIDER_OBSERVATION",
      };
    }
  }

  if (
    !Object.prototype.hasOwnProperty.call(
      ALLOWED_TRANSITIONS,
      input.currentStatus
    ) ||
    !ALLOWED_TRANSITIONS[
      input.currentStatus
    ].includes(input.nextStatus)
  ) {
    return {
      accepted: false,
      reason: "INVALID_STATUS_TRANSITION",
    };
  }

  const kickoff = Date.parse(input.scheduledAt);

  if (!Number.isFinite(kickoff)) {
    return {
      accepted: false,
      reason: "INVALID_FIXTURE_KICKOFF",
    };
  }

  if (
    (
      input.nextStatus === "LIVE" ||
      input.nextStatus === "HALF_TIME" ||
      input.nextStatus === "FINISHED"
    ) &&
    kickoff > incoming + 30000
  ) {
    return {
      accepted: false,
      reason: "PREMATURE_MATCH_STATUS",
    };
  }

  return { accepted: true };
}
