
import { NextResponse } from "next/server";
import {
  requestInteractiveProvider,
} from "@/lib/discovery/sync/interactive-provider";


export const runtime = "nodejs";
export const dynamic = "force-dynamic";



async function fetchFootballData(
  endpoint: string,
  apiKey: string
): Promise<{ data: unknown[]; available: boolean }> {
  try {
    const url = new URL(
      endpoint,
      "https://v3.football.api-sports.io/"
    );

    const result = await requestInteractiveProvider(
      "football",
      url.pathname,
      Object.fromEntries(url.searchParams.entries())
    );

    return {
      data: result.data,
      available: true,
    };
  } catch (error) {
    console.error("[Football provider request failed]", endpoint, error);
    return { data: [], available: false };
  }
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ fixtureId: string }> }
) {
  try {
    const apiKey = process.env.API_FOOTBALL_KEY;

    if (!apiKey) {
      return NextResponse.json(
        { success: false, message: "Football data is unavailable." },
        { status: 503 }
      );
    }

    const { fixtureId: rawFixtureId } = await context.params;
    const fixtureId = Number(rawFixtureId);

    if (!Number.isSafeInteger(fixtureId) || fixtureId <= 0) {
      return NextResponse.json(
        { success: false, message: "Invalid fixture ID." },
        { status: 400 }
      );
    }

    const fixtureResult = await fetchFootballData(
      `fixtures?id=${fixtureId}`,
      apiKey
    );

    const fixture = fixtureResult.data[0];

    if (!fixtureResult.available) {
      return NextResponse.json(
        {
          success: false,
          message: "Unable to retrieve this fixture from the football provider.",
        },
        { status: 502 }
      );
    }

    if (!fixture) {
      return NextResponse.json(
        { success: false, message: "Match not found." },
        { status: 404 }
      );
    }

    const fixtureData = fixture as {
      league?: { id?: number; season?: number };
    };

    const leagueId = fixtureData.league?.id;
    const season = fixtureData.league?.season;

    const [eventsResult, statisticsResult, lineupsResult, playersResult, standingsResult] =
      await Promise.all([
        fetchFootballData(
          `fixtures/events?fixture=${fixtureId}`,
          apiKey
        ),
        fetchFootballData(
          `fixtures/statistics?fixture=${fixtureId}`,
          apiKey
        ),
        fetchFootballData(
          `fixtures/lineups?fixture=${fixtureId}`,
          apiKey
        ),
        fetchFootballData(
          `fixtures/players?fixture=${fixtureId}`,
          apiKey
        ),
        typeof leagueId === "number" && typeof season === "number"
          ? fetchFootballData(
              `standings?league=${leagueId}&season=${season}`,
              apiKey
            )
          : Promise.resolve({ data: [], available: false }),
      ]);

    return NextResponse.json(
      {
        success: true,
        fixture,
        events: eventsResult.data,
        statistics: statisticsResult.data,
        lineups: lineupsResult.data,
        players: playersResult.data,
        standings: standingsResult.data,
        dataAvailability: {
          events: eventsResult.available,
          statistics: statisticsResult.available,
          lineups: lineupsResult.available,
          players: playersResult.available,
          standings: standingsResult.available,
        },
        updatedAt: new Date().toISOString(),
      },
      {
        headers: { "Cache-Control": "no-store, max-age=0" },
      }
    );
  } catch (error) {
    console.error("Match centre API failed:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Unable to load match details right now.",
      },
      { status: 502 }
    );
  }
}
