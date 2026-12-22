import type {
  FixtureNormalizationResult,
  PredictionFixtureStatus,
  PredictionFixtureTeam,
} from "../fixture-types";

import {
  isValidPredictionScore,
} from "../score-rules";

type JsonRecord = Record<string, unknown>;

function record(value: unknown): JsonRecord | null {
  return typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
    ? value as JsonRecord
    : null;
}

function positiveId(value: unknown): string | null {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0
    ? String(value)
    : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim()
    ? value.trim()
    : null;
}

function httpsUrl(value: unknown): string | null {
  const candidate = text(value);

  if (!candidate) return null;

  try {
    const url = new URL(candidate);

    return url.protocol === "https:" &&
      !url.username &&
      !url.password
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

function normalizeTeam(
  value: unknown
): PredictionFixtureTeam | null {
  const team = record(value);

  if (!team) return null;

  const providerTeamId = positiveId(team.id);
  const name = text(team.name);

  if (!providerTeamId || !name) return null;

  return {
    providerTeamId,
    name,
    logoUrl: httpsUrl(team.logo),
  };
}

function mapStatus(
  status: string
): PredictionFixtureStatus | null {
  switch (status) {
    case "NS":
      return "SCHEDULED";

    case "1H":
    case "2H":
    case "ET":
    case "P":
    case "BT":
    case "LIVE":
      return "LIVE";

    case "HT":
      return "HALF_TIME";

    case "FT":
    case "AET":
    case "PEN":
      return "FINISHED";

    case "PST":
    case "POST":
      return "POSTPONED";

    case "CANC":
    case "CANCELLED":
    case "CANCELL":
      return "CANCELLED";

    default:
      return null;
  }
}

export function isFootballFixtureArray(
  value: unknown
): value is unknown[] {
  return Array.isArray(value);
}

export function normalizeFootballFixture(
  value: unknown
): FixtureNormalizationResult {
  const item = record(value);

  if (!item) {
    return { valid: false, reason: "INVALID_FIXTURE" };
  }

  const fixture = record(item.fixture);
  const league = record(item.league);
  const teams = record(item.teams);
  const goals = record(item.goals);

  if (!fixture || !teams) {
    return {
      valid: false,
      reason: "MISSING_FIXTURE_DATA",
    };
  }

  const providerFixtureId = positiveId(fixture.id);
  const date = text(fixture.date);
  const providerStatus = text(
    record(fixture.status)?.short
  );

  if (!providerFixtureId || !date || !providerStatus) {
    return {
      valid: false,
      reason: "INVALID_FIXTURE_IDENTITY",
    };
  }

  const kickoff = Date.parse(date);

  if (!Number.isFinite(kickoff) ||
      !/(Z|[+-][0-9]{2}:[0-9]{2})$/i.test(date)) {
    return {
      valid: false,
      reason: "INVALID_KICKOFF",
    };
  }

  const status = mapStatus(providerStatus);

  if (!status) {
    return {
      valid: false,
      reason: "UNSUPPORTED_FIXTURE_STATUS",
    };
  }

  const homeTeam = normalizeTeam(teams.home);
  const awayTeam = normalizeTeam(teams.away);

  if (
    !homeTeam ||
    !awayTeam ||
    homeTeam.providerTeamId === awayTeam.providerTeamId
  ) {
    return {
      valid: false,
      reason: "INVALID_TEAM_IDENTITY",
    };
  }

  const rawHomeScore = goals?.home;
  const rawAwayScore = goals?.away;

  const homeScore = isValidPredictionScore(
    rawHomeScore,
    "football"
  ) ? rawHomeScore : null;

  const awayScore = isValidPredictionScore(
    rawAwayScore,
    "football"
  ) ? rawAwayScore : null;

  if (
    status === "FINISHED" &&
    (homeScore === null || awayScore === null)
  ) {
    return {
      valid: false,
      reason: "FINAL_SCORE_REQUIRED",
    };
  }

  return {
    valid: true,
    fixture: {
      sportSlug: "football",
      providerName: "API_SPORTS_FOOTBALL",
      providerFixtureId,

      providerCompetitionId: positiveId(league?.id),

      providerSeason:
        typeof league?.season === "number" &&
        Number.isSafeInteger(league.season) &&
        league.season >= 1900 &&
        league.season <= 2100
          ? String(league.season)
          : null,
      competitionName: text(league?.name),

      homeTeam,
      awayTeam,

      scheduledAt: new Date(kickoff).toISOString(),
      venue: text(record(fixture.venue)?.name),

      status,
      providerStatus,

      homeScore,
      awayScore,
    },
  };
}
