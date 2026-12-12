import type {
  NormalizedPredictionFixture,
} from "./fixture-types";

export type PredictionTeamRecord = {
  id: number;
  sportId: number;
  name: string;
  providerName: string | null;
  providerTeamId: string | null;
  isActive: boolean;
};

export type PredictionTeamResolution =
  | {
      resolved: true;
      homeTeamId: number;
      awayTeamId: number;
    }
  | {
      resolved: false;
      reason: string;
    };

export function resolvePredictionTeams(
  fixture: NormalizedPredictionFixture,
  sportId: number,
  teams: PredictionTeamRecord[]
): PredictionTeamResolution {
  const eligibleTeams = teams.filter(
    (team) =>
      team.sportId === sportId &&
      team.isActive &&
      team.providerName === fixture.providerName
  );

  const homeMatches = eligibleTeams.filter(
    (team) =>
      team.providerTeamId ===
        fixture.homeTeam.providerTeamId
  );

  const awayMatches = eligibleTeams.filter(
    (team) =>
      team.providerTeamId ===
        fixture.awayTeam.providerTeamId
  );

  if (
    homeMatches.length > 1 ||
    awayMatches.length > 1
  ) {
    return {
      resolved: false,
      reason: "AMBIGUOUS_TEAM_IDENTITY",
    };
  }

  if (homeMatches.length !== 1) {
    return {
      resolved: false,
      reason: "HOME_TEAM_NOT_RESOLVED",
    };
  }

  if (awayMatches.length !== 1) {
    return {
      resolved: false,
      reason: "AWAY_TEAM_NOT_RESOLVED",
    };
  }

  const homeTeam = homeMatches[0];
  const awayTeam = awayMatches[0];

  if (homeTeam.id === awayTeam.id) {
    return {
      resolved: false,
      reason: "IDENTICAL_DATABASE_TEAMS",
    };
  }

  return {
    resolved: true,
    homeTeamId: homeTeam.id,
    awayTeamId: awayTeam.id,
  };
}
