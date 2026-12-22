/**
 * Common fixture format for all supported sports.
 * Provider-specific data must be normalized before
 * entering the prediction automation engine.
 */

export type PredictionFixtureStatus =
  | "SCHEDULED"
  | "LIVE"
  | "HALF_TIME"
  | "FINISHED"
  | "POSTPONED"
  | "CANCELLED";

export type PredictionFixtureTeam = {
  providerTeamId: string;
  name: string;
  logoUrl: string | null;
};

export type NormalizedPredictionFixture = {
  sportSlug: string;

  providerName: string;
  providerFixtureId: string;

  providerCompetitionId: string | null;
  providerSeason?: string | null;
  competitionName: string | null;

  homeTeam: PredictionFixtureTeam;
  awayTeam: PredictionFixtureTeam;

  scheduledAt: string;
  venue: string | null;

  status: PredictionFixtureStatus;
  providerStatus: string;

  homeScore: number | null;
  awayScore: number | null;
};

export type FixtureNormalizationResult =
  | {
      valid: true;
      fixture: NormalizedPredictionFixture;
    }
  | {
      valid: false;
      reason: string;
    };
