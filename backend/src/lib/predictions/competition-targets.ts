import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import type {
  PredictionCompetitionTarget,
} from "./import-planner";

export type FootballCompetitionTarget =
  PredictionCompetitionTarget & {
    competitionId: number;
    competitionSeasonId: number;
    competitionName: string;
  };

function configuredLeagueIds(): string[] {
  const configured =
    process.env.PREDICTION_FOOTBALL_LEAGUES;

  if (!configured?.trim()) {
    return [];
  }

  const values = configured
    .split(",")
    .map(value => value.trim());

  if (
    values.some(value =>
      !/^[1-9][0-9]*$/.test(value) ||
      !Number.isSafeInteger(Number(value)) ||
      Number(value) > 2147483647
    )
  ) {
    throw new Error(
      "Invalid prediction competition configuration."
    );
  }

  return Array.from(new Set(values));
}

export async function loadFootballCompetitionTargets():
  Promise<FootballCompetitionTarget[]> {
  const allowedLeagues = configuredLeagueIds();

  const result =
    await getDiscoveryPool().query<
      FootballCompetitionTarget
    >(`
      SELECT
        c.id AS "competitionId",
        cs.id AS "competitionSeasonId",
        c.name AS "competitionName",
        c."providerLeagueId",
        cs."providerSeason"
      FROM public.competition_seasons cs
      JOIN public.competitions c
        ON c.id = cs."competitionId"
      JOIN public.sports s
        ON s.id = c."sportId"
      WHERE s.slug = 'football'
        AND s."isActive" = true
        AND c."isActive" = true
        AND c."dataSource" = 'PROVIDER'
        AND c."publicationStatus" = 'PUBLISHED'
        AND c."providerName" = 'API_SPORTS_FOOTBALL'
        AND cs."isCurrent" = true
        AND c."providerLeagueId" IS NOT NULL
        AND cs."providerSeason" IS NOT NULL
        AND (
          cardinality($1::text[]) = 0
          OR c."providerLeagueId" = ANY($1::text[])
        )
      ORDER BY c.id, cs.id
    `, [allowedLeagues]);

  const unique = new Map<
    string,
    FootballCompetitionTarget
  >();

  const conflicts = new Set<string>();

  for (const target of result.rows) {
    if (
      !/^[1-9][0-9]*$/.test(
        target.providerLeagueId
      ) ||
      !Number.isSafeInteger(
        Number(target.providerLeagueId)
      ) ||
      Number(target.providerLeagueId) >
        2147483647 ||
      !/^[0-9]{4}$/.test(
        target.providerSeason
      ) ||
      Number(target.providerSeason) < 1900 ||
      Number(target.providerSeason) > 2100
    ) {
      continue;
    }

    const key =
      `${target.providerLeagueId}:${target.providerSeason}`;

    if (conflicts.has(key)) continue;

    if (unique.has(key)) {
      unique.delete(key);
      conflicts.add(key);
      continue;
    }

    unique.set(key, target);
  }

  return Array.from(unique.values());
}
