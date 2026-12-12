import {
  PREDICTION_AUTOMATION_POLICY,
} from "./config";

import type {
  NormalizedPredictionFixture,
} from "./fixture-types";

import {
  checkFixtureEligibility,
} from "./fixture-eligibility";

export type FootballFixtureQuery = {
  league: number;
  season: number;
  from: string;
  to: string;
  timezone: string;
};

export type PredictionCompetitionTarget = {
  providerLeagueId: string;
  providerSeason: string;
};

export function createFootballFixtureQueries(
  competitions: PredictionCompetitionTarget[],
  now = Date.now()
): FootballFixtureQuery[] {
  if (!Number.isFinite(now)) {
    throw new Error("Invalid import reference time.");
  }

  const from = new Date(now)
    .toISOString()
    .slice(0, 10);

  const to = new Date(
    now +
      PREDICTION_AUTOMATION_POLICY.fixtureWindowDays *
        24 * 60 * 60 * 1000
  ).toISOString().slice(0, 10);

  const queries: FootballFixtureQuery[] = [];
  const seen = new Set<string>();

  for (const competition of competitions) {
    if (
      !/^[1-9][0-9]*$/.test(
        competition.providerLeagueId
      ) ||
      !/^[0-9]{4}$/.test(
        competition.providerSeason
      )
    ) {
      continue;
    }

    const league =
      Number(competition.providerLeagueId);

    const season =
      Number(competition.providerSeason);

    if (
      !Number.isSafeInteger(league) ||
      league > 2147483647 ||
      season < 1900 ||
      season > 2100
    ) {
      continue;
    }

    const key = `${league}:${season}`;

    if (seen.has(key)) {
      continue;
    }

    seen.add(key);

    queries.push({
      league,
      season,
      from,
      to,
      timezone: "UTC",
    });
  }

  return queries;
}

export function selectUpcomingPredictionFixtures(
  fixtures: NormalizedPredictionFixture[],
  now = Date.now()
): NormalizedPredictionFixture[] {
  const unique = new Map<
    string,
    NormalizedPredictionFixture
  >();

  const conflicted = new Set<string>();

  for (const fixture of fixtures) {
    const key = JSON.stringify([
      fixture.providerName,
      fixture.providerFixtureId,
    ]);

    if (conflicted.has(key)) {
      continue;
    }

    const existing = unique.get(key);

    if (existing) {
      const conflict =
        existing.sportSlug !== fixture.sportSlug ||
        existing.status !== fixture.status ||
        existing.providerSeason !== fixture.providerSeason ||
        existing.scheduledAt !== fixture.scheduledAt ||
        existing.providerCompetitionId !==
          fixture.providerCompetitionId ||
        existing.homeTeam.providerTeamId !==
          fixture.homeTeam.providerTeamId ||
        existing.awayTeam.providerTeamId !==
          fixture.awayTeam.providerTeamId;

      if (conflict) {
        unique.delete(key);
        conflicted.add(key);
      }

      continue;
    }

    unique.set(key, fixture);
  }

  return Array.from(unique.values())
    .filter(fixture =>
      checkFixtureEligibility(fixture, now).eligible
    )
    .sort((a, b) =>
      Date.parse(a.scheduledAt) -
        Date.parse(b.scheduledAt) ||
      a.providerFixtureId.localeCompare(
        b.providerFixtureId
      )
    );
}
