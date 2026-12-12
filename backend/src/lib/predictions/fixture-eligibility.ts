import type {
  NormalizedPredictionFixture,
} from "./fixture-types";

import {
  PREDICTION_AUTOMATION_POLICY,
} from "./config";

export type FixtureEligibility =
  | { eligible: true }
  | {
      eligible: false;
      reason: string;
    };

export type ExistingPredictionMatch = {
  id: number;
  sportId: number;
  homeTeamId: number;
  awayTeamId: number;
  scheduledAt: string;
  providerName?: string | null;
  providerFixtureId?: string | null;
  apiFootballFixtureId?: number | null;
};

export function checkFixtureEligibility(
  fixture: NormalizedPredictionFixture,
  now = Date.now()
): FixtureEligibility {
  if (!Number.isFinite(now)) {
    return {
      eligible: false,
      reason: "INVALID_REFERENCE_TIME",
    };
  }

  if (fixture.status !== "SCHEDULED") {
    return {
      eligible: false,
      reason: "FIXTURE_NOT_SCHEDULED",
    };
  }

  if (
    !fixture.providerName.trim() ||
    !fixture.providerFixtureId.trim()
  ) {
    return {
      eligible: false,
      reason: "MISSING_PROVIDER_IDENTITY",
    };
  }

  if (
    !fixture.providerCompetitionId ||
    !fixture.competitionName
  ) {
    return {
      eligible: false,
      reason: "MISSING_COMPETITION_IDENTITY",
    };
  }

  if (
    !fixture.homeTeam.providerTeamId ||
    !fixture.awayTeam.providerTeamId ||
    fixture.homeTeam.providerTeamId ===
      fixture.awayTeam.providerTeamId
  ) {
    return {
      eligible: false,
      reason: "INVALID_TEAM_IDENTITIES",
    };
  }

  const kickoff = Date.parse(fixture.scheduledAt);

  if (!Number.isFinite(kickoff)) {
    return {
      eligible: false,
      reason: "INVALID_KICKOFF",
    };
  }

  if (kickoff <= now) {
    return {
      eligible: false,
      reason: "KICKOFF_ALREADY_REACHED",
    };
  }

  const windowEnd =
    now +
    PREDICTION_AUTOMATION_POLICY.fixtureWindowDays *
      24 * 60 * 60 * 1000;

  if (kickoff > windowEnd) {
    return {
      eligible: false,
      reason: "OUTSIDE_IMPORT_WINDOW",
    };
  }

  return { eligible: true };
}

export function findDuplicateFixture(
  fixture: NormalizedPredictionFixture,
  matches: ExistingPredictionMatch[],
  sportId: number,
  homeTeamId: number,
  awayTeamId: number
): ExistingPredictionMatch | null {
  const kickoff = Date.parse(fixture.scheduledAt);

  return matches.find((match) => {
    const sameProviderFixture =
      match.providerName === fixture.providerName &&
      match.providerFixtureId === fixture.providerFixtureId;

    if (sameProviderFixture) {
      return true;
    }

    const sameLegacyFootballFixture =
      fixture.providerName === "API_SPORTS_FOOTBALL" &&
      match.apiFootballFixtureId != null &&
      String(match.apiFootballFixtureId) ===
        fixture.providerFixtureId;

    if (sameLegacyFootballFixture) {
      return true;
    }

    if (match.sportId !== sportId) {
      return false;
    }

    const sameTeams =
      (
        match.homeTeamId === homeTeamId &&
        match.awayTeamId === awayTeamId
      ) ||
      (
        match.homeTeamId === awayTeamId &&
        match.awayTeamId === homeTeamId
      );

    const existingKickoff =
      Date.parse(match.scheduledAt);

    return (
      sameTeams &&
      Number.isFinite(kickoff) &&
      Number.isFinite(existingKickoff) &&
      Math.abs(existingKickoff - kickoff) <
        6 * 60 * 60 * 1000
    );
  }) ?? null;
}
