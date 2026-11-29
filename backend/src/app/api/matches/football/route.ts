
import { NextResponse } from "next/server";
import {
  requestInteractiveProvider,
} from "@/lib/discovery/sync/interactive-provider";


export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FIXTURE_CACHE_TTL_MS = 5 * 60 * 1000;

type ApiFixture = {
  fixture?: {
    id?: number;
    date?: string;
    status?: {
      short?: string;
      long?: string;
      elapsed?: number | null;
    };
    venue?: { name?: string | null };
  };
  league?: {
    id?: number;
    name?: string;
    logo?: string | null;
    country?: string;
    season?: number;
  };
  teams?: {
    home?: {
      id?: number;
      name?: string;
      logo?: string | null;
    };
    away?: {
      id?: number;
      name?: string;
      logo?: string | null;
    };
  };
  goals?: {
    home?: number | null;
    away?: number | null;
  };
};

type FixtureCacheEntry = {
  expiresAt: number;
  data: ApiFixture[];
};

const fixtureCache = new Map<string, FixtureCacheEntry>();

// Reuse an existing request when the same date is requested concurrently.
const fixtureRequests = new Map<string, Promise<ApiFixture[]>>()

function lagosDateString(date: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Africa/Lagos",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);

  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value])
  );

  return `${values.year}-${values.month}-${values.day}`;
}

function addDays(dateString: string, days: number) {
  const date = new Date(`${dateString}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function isValidDateString(
  value: string | null
): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const date = new Date(`${value}T00:00:00Z`);

  return (
    !Number.isNaN(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
}


async function getCachedFixtures(
  date: string,
  apiKey: string
): Promise<ApiFixture[]> {
  const cached = fixtureCache.get(date);

  // Return fresh cached fixtures without contacting the provider.
  if (cached && cached.expiresAt > Date.now()) {
    return cached.data;
  }

  // Reuse a request already running for this date.
  const existingRequest = fixtureRequests.get(date);

  if (existingRequest) {
    return existingRequest;
  }

  const request = (async (): Promise<ApiFixture[]> => {
    try {
      const result = await requestInteractiveProvider(
        "football",
        "/fixtures",
        {
          date,
          timezone: "Africa/Lagos",
        }
      );

      const data = result.data as ApiFixture[];

      // Store even an empty successful response.
      fixtureCache.set(date, {
        data,
        expiresAt: Date.now() + FIXTURE_CACHE_TTL_MS,
      });

      return data;
    } catch (error) {
      // Keep showing previously fetched fixtures when the provider fails.
      if (cached) {
        console.warn(
          `Using stale football fixtures for ${date}:`,
          error
        );

        return cached.data;
      }

      // No cache exists for this date, so the provider failure must surface.
      throw error;
    }
  })();

  fixtureRequests.set(date, request);

  try {
    return await request;
  } finally {
    if (fixtureRequests.get(date) === request) {
      fixtureRequests.delete(date);
    }
  }
}


function mapFixture(fixture: ApiFixture) {
  const id = fixture.fixture?.id;
  const scheduledAt = fixture.fixture?.date;
  const home = fixture.teams?.home;
  const away = fixture.teams?.away;

  if (
    typeof id !== "number" ||
    !scheduledAt ||
    Number.isNaN(Date.parse(scheduledAt)) ||
    !home?.name ||
    !away?.name
  ) {
    return null;
  }

  const providerStatus =
    fixture.fixture?.status?.short?.toUpperCase() ?? "NS";

  let status:
    | "SCHEDULED"
    | "LIVE"
    | "HALF_TIME"
    | "FINISHED"
    | "POSTPONED"
    | "CANCELLED" = "SCHEDULED";

  if (
    ["1H", "2H", "ET", "P", "BT", "LIVE"].includes(
      providerStatus
    )
  ) {
    status = "LIVE";
  } else if (providerStatus === "HT") {
    status = "HALF_TIME";
  } else if (["FT", "AET", "PEN"].includes(providerStatus)) {
    status = "FINISHED";
  } else if (["PST", "POST"].includes(providerStatus)) {
    status = "POSTPONED";
  } else if (["CANC", "CANCELL"].includes(providerStatus)) {
    status = "CANCELLED";
  }

  return {
    id,
    fixtureId: id,
    leagueId: fixture.league?.id ?? null,
    season: fixture.league?.season ?? null,
    homeTeamId: home.id ?? null,
    awayTeamId: away.id ?? null,
    homeTeam: home.name,
    awayTeam: away.name,
    homeTeamShortName: home.name,
    awayTeamShortName: away.name,
    homeTeamLogo: home.logo ?? null,
    awayTeamLogo: away.logo ?? null,
    leagueLogo: fixture.league?.logo ?? null,
    competition: getLeagueDisplayName(
      fixture.league?.id,
      fixture.league?.name ?? "Football",
      fixture.league?.country
    ),
    country: fixture.league?.country ?? null,
    venue: fixture.fixture?.venue?.name ?? null,
    scheduledAt: new Date(scheduledAt).toISOString(),
    status,
    providerStatus,
    elapsed: fixture.fixture?.status?.elapsed ?? null,
    homeScore: fixture.goals?.home ?? null,
    awayScore: fixture.goals?.away ?? null,
  };
}

const priorityFootballLeagues = [
  { id: 39, country: "England", names: ["Premier League", "EPL"], label: "EPL" },
  { id: 140, country: "Spain", names: ["La Liga", "LaLiga"], label: "LaLiga" },
  { id: 78, country: "Germany", names: ["Bundesliga"], label: "Bundesliga" },
  { id: 135, country: "Italy", names: ["Serie A"], label: "Serie A" },
  { id: 61, country: "France", names: ["Ligue 1"], label: "Ligue 1" },
  {
    id: 332,
    country: "Nigeria",
    names: [
      "NPFL",
      "Nigeria Premier Football League",
      "Nigeria Professional Football League",
      "Premier League",
    ],
    label: "NPFL",
  },
];

function normalizeLeagueText(value: string | null | undefined) {
  return (value ?? "").trim().toLowerCase();
}

function findPriorityLeague(
  leagueId: number | null | undefined,
  name: string,
  country: string | null | undefined
) {
  if (leagueId != null) {
    return priorityFootballLeagues.find(
      (league) => league.id === leagueId
    );
  }

  return priorityFootballLeagues.find(
    (league) =>
      normalizeLeagueText(league.country) === normalizeLeagueText(country) &&
      league.names.some(
        (alias) => normalizeLeagueText(alias) === normalizeLeagueText(name)
      )
  );
}

function getLeagueDisplayName(
  leagueId: number | null | undefined,
  name: string,
  country: string | null | undefined
) {
  return findPriorityLeague(leagueId, name, country)?.label ?? name;
}

const keyTeams = [
  "liverpool",
  "arsenal",
  "manchester united",
  "manchester city",
  "chelsea",
  "tottenham",
  "atletico madrid",
  "barcelona",
  "barca",
  "crystal palace",
  "newcastle",
  "brighton",
  "hull",
  "brentford",
  "sunderland",
  "bournemouth",
  "fulham",
  "everton",
  "coventry",
  "aston villa",
  "katsina united",
  "plateau united",
  "espanyol",
  "ikorodu city",
  "shooting stars",
  "rivers united",
  "inter lagos united",
  "enyimba",
  "nasarawa",
  "kano pillars",
  "barau fc",
  "kwara united",
  "warri wolves",
  "bendel insurance",
  "kun khalifat fc",
];

function getLeaguePriority(
  leagueId: number | null | undefined,
  name: string,
  country: string | null | undefined
) {
  const league = findPriorityLeague(leagueId, name, country);

  if (league) {
    return priorityFootballLeagues.indexOf(league);
  }

  if (normalizeLeagueText(name).includes("premier league")) {
    return priorityFootballLeagues.length;
  }

  return priorityFootballLeagues.length + 1;
}

function getKeyTeamPriority(home: string, away: string) {
  return keyTeams.some(
    (team) =>
      home.toLowerCase().includes(team) ||
      away.toLowerCase().includes(team)
  )
    ? 0
    : 1;
}

export async function GET(request: Request) {
  try {
    const apiKey = process.env.API_FOOTBALL_KEY;

    if (!apiKey) {
      return NextResponse.json(
        {
          success: false,
          message: "Football fixtures are temporarily unavailable.",
        },
        { status: 503 }
      );
    }

    const { searchParams } = new URL(request.url);
    const requestedDate = searchParams.get("date");
    const hasSelectedDate = isValidDateString(requestedDate);

    if (requestedDate && !hasSelectedDate) {
      return NextResponse.json(
        {
          success: false,
          message: "The selected date is invalid. Use YYYY-MM-DD.",
        },
        { status: 400 }
      );
    }

    const today = lagosDateString(new Date());
    const startDate = hasSelectedDate ? requestedDate : today;
    const dates = hasSelectedDate
      ? [startDate]
      : [startDate, addDays(startDate, 1)];

    const results = await Promise.all(
      dates.map((date) => getCachedFixtures(date, apiKey))
    );

    const fixtures = results
      .flat()
      .map(mapFixture)
      .filter((fixture) => fixture !== null)
      .sort((a, b) => {
        const leagueDifference =
          getLeaguePriority(a.leagueId, a.competition, a.country) -
          getLeaguePriority(b.leagueId, b.competition, b.country);

        if (leagueDifference !== 0) return leagueDifference;

        const keyDifference =
          getKeyTeamPriority(a.homeTeam, a.awayTeam) -
          getKeyTeamPriority(b.homeTeam, b.awayTeam);

        if (keyDifference !== 0) return keyDifference;

        return (
          new Date(a.scheduledAt).getTime() -
          new Date(b.scheduledAt).getTime()
        );
      });

    const liveMatches = fixtures.filter(
      (fixture) =>
        fixture.status === "LIVE" ||
        fixture.status === "HALF_TIME"
    );

    const upcomingMatches = fixtures.filter(
      (fixture) => fixture.status === "SCHEDULED"
    );

    return NextResponse.json(
      {
        success: true,
        liveMatches,
        upcomingMatches,
        matches: fixtures,
        selectedDate: hasSelectedDate ? startDate : null,
        dateRange: {
          from: startDate,
          to: dates[dates.length - 1],
          timeZone: "Africa/Lagos",
        },
        counts: {
          live: liveMatches.length,
          upcoming: upcomingMatches.length,
        },
        updatedAt: new Date().toISOString(),
      },
      {
        headers: {
          "Cache-Control": "no-store, max-age=0",
        },
      }
    );
  } catch (error) {
    console.error("Football fixture feed failed:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Football fixtures are temporarily unavailable.",
      },
      {
        status: 502,
        headers: {
          "Cache-Control": "no-store, max-age=0",
        },
      }
    );
  }
}
