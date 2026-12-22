import { NextResponse } from "next/server";
import { db } from "@/lib/prisma";

import {
  requestPersistentProvider,
} from "@/lib/discovery/sync/provider-service";

import {
  normalizeFootballFixture,
  isFootballFixtureArray,
} from "@/lib/predictions/adapters/football";

import {
  calculateTeamForm,
  calculateHeadToHead,
} from "@/lib/predictions/statistical-insights";

import {
  PredictionRequestBudget,
} from "@/lib/predictions/request-budget";

import type {
  NormalizedPredictionFixture,
} from "@/lib/predictions/fixture-types";

export const dynamic = "force-dynamic";

function unavailable() {
  return NextResponse.json(
    {
      available: false,
      homeForm: null,
      awayForm: null,
      headToHead: null,
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}

function validProviderId(
  value: string | null
): value is string {
  return (
    typeof value === "string" &&
    /^[1-9]\d{0,9}$/.test(value) &&
    Number(value) <= 2147483647
  );
}

const activeRequests = new Map<
  number,
  Promise<Response>
>();

async function loadInsights(
  matchId: number
): Promise<Response> {
  const match = await db.orm.public.Match
    .where({ id: matchId })
    .first();

  if (
    !match ||
    match.status !== "SCHEDULED" ||
    match.predictionsClosedAt != null ||
    match.matchDataSource ===
      "API_FOOTBALL_IMPORT_PENDING"
  ) {
    return unavailable();
  }

  const kickoff = Date.parse(match.scheduledAt);

  const deadline = Math.min(
    kickoff,
    Date.parse(
      match.predictionClosesAt ??
      match.scheduledAt
    )
  );

  if (
    !Number.isFinite(deadline) ||
    deadline <= Date.now()
  ) {
    return unavailable();
  }

  const [sport, home, away] = await Promise.all([
    db.orm.public.Sport
      .where({ id: match.sportId })
      .first(),

    db.orm.public.Team
      .where({ id: match.homeTeamId })
      .first(),

    db.orm.public.Team
      .where({ id: match.awayTeamId })
      .first(),
  ]);

  if (
    !sport ||
    !sport.isActive ||
    sport.slug !== "football" ||
    !home ||
    !away ||
    !home.isActive ||
    !away.isActive ||
    home.sportId !== sport.id ||
    away.sportId !== sport.id ||
    home.providerName !== "API_SPORTS_FOOTBALL" ||
    away.providerName !== "API_SPORTS_FOOTBALL" ||
    !validProviderId(home.providerTeamId) ||
    !validProviderId(away.providerTeamId) ||
    home.providerTeamId === away.providerTeamId
  ) {
    return unavailable();
  }

  const budget = new PredictionRequestBudget(3);

  const cutoff = Math.min(
    kickoff,
    Date.now()
  );

  async function getFixtures(
    endpoint: string,
    parameters: Record<string, string | number>
  ): Promise<NormalizedPredictionFixture[]> {
    try {
      const response =
        await requestPersistentProvider(
          "football",
          endpoint,
          parameters,
          isFootballFixtureArray,
          budget,
          "BACKGROUND"
        );

      if (
        response.pagination &&
        response.pagination.total > 1
      ) {
        return [];
      }

      const fixtures:
        NormalizedPredictionFixture[] = [];

      for (const item of response.data) {
        const normalized =
          normalizeFootballFixture(item);

        if (normalized.valid) {
          fixtures.push(normalized.fixture);
        }
      }

      return fixtures;
    } catch {
      // Insights must never prevent participation.
      return [];
    }
  }

  const homeFixtures = await getFixtures(
    "/fixtures",
    {
      team: Number(home.providerTeamId),
      last: 5,
      status: "FT",
      timezone: "UTC",
    }
  );

  const awayFixtures = await getFixtures(
    "/fixtures",
    {
      team: Number(away.providerTeamId),
      last: 5,
      status: "FT",
      timezone: "UTC",
    }
  );

  const meetings = await getFixtures(
    "/fixtures/headtohead",
    {
      h2h:
        `${home.providerTeamId}-${away.providerTeamId}`,
      last: 5,
      status: "FT",
      timezone: "UTC",
    }
  );

  const homeForm = calculateTeamForm(
    homeFixtures,
    home.providerTeamId,
    cutoff
  );

  const awayForm = calculateTeamForm(
    awayFixtures,
    away.providerTeamId,
    cutoff
  );

  const headToHead = calculateHeadToHead(
    meetings,
    home.providerTeamId,
    away.providerTeamId,
    cutoff
  );

  const available = Boolean(
    homeForm || awayForm || headToHead
  );

  return NextResponse.json(
    {
      available,
      homeForm,
      awayForm,
      headToHead,
    },
    {
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}

export async function GET(
  _request: Request,
  context: {
    params: Promise<{ id: string }>;
  }
) {
  try {
    const { id } = await context.params;

    if (!/^[1-9]\d{0,9}$/.test(id)) {
      return unavailable();
    }

    const matchId = Number(id);

    if (
      !Number.isSafeInteger(matchId) ||
      matchId > 2147483647
    ) {
      return unavailable();
    }

    const existing =
      activeRequests.get(matchId);

    if (existing) {
      return (await existing).clone();
    }

    if (activeRequests.size >= 10) {
      return unavailable();
    }

    const pending = loadInsights(matchId);

    activeRequests.set(matchId, pending);

    try {
      return (await pending).clone();
    } finally {
      if (
        activeRequests.get(matchId) === pending
      ) {
        activeRequests.delete(matchId);
      }
    }
  } catch {
    return unavailable();
  }
}
