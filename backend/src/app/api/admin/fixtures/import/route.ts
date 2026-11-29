
import { NextResponse } from "next/server";
import {
  requestInteractiveProvider,
} from "@/lib/discovery/sync/interactive-provider";

import { requirePermission } from "@/lib/admin/require-admin";
import { db } from "@/lib/prisma";
import {
  normalizeFootballFixture,
} from "@/lib/predictions/adapters/football";
import {
  resolvePredictionTeams,
} from "@/lib/predictions/team-resolution";
import {
  lockPredictionSport,
} from "@/lib/predictions/fixture-lock";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ApiFixture = {
  fixture?: {
    id?: number;
    date?: string;
    status?: {
      short?: string;
    };
    venue?: {
      name?: string | null;
    };
  };
  league?: {
    name?: string;
  };
  teams?: {
    home?: {
      name?: string;
    };
    away?: {
      name?: string;
    };
  };
};

export async function POST(request: Request) {
  try {
    const auth = await requirePermission("predictions:manage");
    if (!auth.authorized) {
      return auth.response;
    }

    const apiKey = process.env.API_FOOTBALL_KEY;

    if (!apiKey) {
      return NextResponse.json(
        {
          success: false,
          message: "API_FOOTBALL_KEY is not configured.",
        },
        { status: 503 }
      );
    }

    let body: { fixtureIds?: unknown };

    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { success: false, message: "Request body must be valid JSON." },
        { status: 400 }
      );
    }

    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      !Array.isArray(body.fixtureIds) ||
      body.fixtureIds.length < 1 ||
      body.fixtureIds.length > 20
    ) {
      return NextResponse.json(
        {
          success: false,
          message: "Select between 1 and 20 fixture IDs per import.",
        },
        { status: 400 }
      );
    }

    const fixtureIds = body.fixtureIds as unknown[];

    if (
      fixtureIds.some(
        (id) =>
          typeof id !== "number" ||
          !Number.isSafeInteger(id) ||
          id <= 0 ||
          id > 2147483647
      )
    ) {
      return NextResponse.json(
        {
          success: false,
          message: "Every fixture ID must be a positive integer.",
        },
        { status: 400 }
      );
    }

    const ids = Array.from(new Set(fixtureIds as number[]));

    if (ids.length !== fixtureIds.length) {
      return NextResponse.json(
        {
          success: false,
          message: "Duplicate fixture IDs were submitted. Remove duplicates and retry.",
        },
        { status: 400 }
      );
    }

    const [teams, matches, sports] = await Promise.all([
      db.orm.public.Team.all(),
      db.orm.public.Match.all(),
      db.orm.public.Sport.all(),
    ]);

    const footballSport = sports.find(
      (sport) => sport.slug === "football" && sport.isActive
    );

    if (!footballSport) {
      return NextResponse.json(
        {
          success: false,
          message: "An active Football sport record was not found.",
        },
        { status: 409 }
      );
    }

    // Verify selected fixtures using the shared provider service.
    // Never trust client-submitted match details.
    const result = await requestInteractiveProvider(
      "football",
      "/fixtures",
      {
        ids: ids.join("-"),
        timezone: "Africa/Lagos",
      }
    );

    const requestsRemaining =
      result.quota?.dailyRemaining != null
        ? String(result.quota.dailyRemaining)
        : null;

    const observedAt = Date.parse(result.fetchedAt);

    if (
      !Number.isFinite(observedAt) ||
      observedAt > Date.now() + 30000 ||
      Date.now() - observedAt > 60000 ||
      (result.pagination?.total ?? 1) > 1
    ) {
      return NextResponse.json(
        {
          success: false,
          message: "Fixture verification is stale or incomplete. Please retry.",
          requestsRemaining,
        },
        { status: 503 }
      );
    }

    const providerFixtures = result.data as ApiFixture[];
    const providerById = new Map<number, ApiFixture>();

    for (const fixture of providerFixtures) {
      const id = fixture.fixture?.id;

      if (typeof id === "number" && ids.includes(id)) {
        if (providerById.has(id)) {
          return NextResponse.json(
            {
              success: false,
              message: "The provider returned duplicate fixture records.",
              requestsRemaining,
            },
            { status: 502 }
          );
        }

        providerById.set(id, fixture);
      }
    }

    const imported: Array<{
      fixtureId: number;
      matchId: number;
      homeTeam: string;
      awayTeam: string;
    }> = [];

    const skipped: Array<{
      fixtureId: number;
      reason: string;
    }> = [];

    for (const fixtureId of ids) {
      const fixture = providerById.get(fixtureId);

      if (!fixture) {
        skipped.push({
          fixtureId,
          reason: "Fixture was not returned by API-Football.",
        });
        continue;
      }

      const homeName = fixture.teams?.home?.name;
      const awayName = fixture.teams?.away?.name;
      const kickoff = fixture.fixture?.date;
      const status = fixture.fixture?.status?.short?.toUpperCase();

      if (!homeName || !awayName || !kickoff || Number.isNaN(Date.parse(kickoff))) {
        skipped.push({
          fixtureId,
          reason: "Fixture is missing valid team names or kickoff time.",
        });
        continue;
      }

      // This first importer accepts only fixtures not yet started.
      // Completed fixtures need a separate, reviewed historical import flow.
      if (status !== "NS") {
        skipped.push({
          fixtureId,
          reason: `Status ${status ?? "UNKNOWN"} is not eligible for this initial importer. Only confirmed NS fixtures can be imported.`,
        });
        continue;
      }

      const normalized =
        normalizeFootballFixture(fixture);

      if (
        normalized.valid === false ||
        normalized.fixture.providerFixtureId !==
          String(fixtureId)
      ) {
        skipped.push({
          fixtureId,
          reason: "Provider fixture identity could not be verified.",
        });
        continue;
      }

      const verifiedFixture = normalized.fixture;

      const resolution = resolvePredictionTeams(
        verifiedFixture,
        footballSport.id,
        teams
      );

      if (resolution.resolved === false) {
        skipped.push({
          fixtureId,
          reason: resolution.reason,
        });
        continue;
      }

      const homeTeam = teams.find(
        (team) => team.id === resolution.homeTeamId
      );

      const awayTeam = teams.find(
        (team) => team.id === resolution.awayTeamId
      );

      if (!homeTeam || !awayTeam) {
        skipped.push({
          fixtureId,
          reason: "Verified teams are unavailable.",
        });
        continue;
      }

      const alreadyImported = matches.some(
        (match) => match.apiFootballFixtureId === fixtureId
      );

      if (alreadyImported) {
        skipped.push({
          fixtureId,
          reason: "This API-Football fixture ID already exists in SportyFanz.",
        });
        continue;
      }

      const kickoffTime = Date.parse(kickoff);
      const possibleDuplicate = matches.some((match) => {
        const sameTeams =
          (
            match.homeTeamId === homeTeam.id &&
            match.awayTeamId === awayTeam.id
          ) ||
          (
            match.homeTeamId === awayTeam.id &&
            match.awayTeamId === homeTeam.id
          );

        const existingTime = Date.parse(match.scheduledAt);

        return (
          sameTeams &&
          Number.isFinite(existingTime) &&
          Math.abs(existingTime - kickoffTime) < 6 * 60 * 60 * 1000
        );
      });

      if (possibleDuplicate) {
        skipped.push({
          fixtureId,
          reason: "A possible match with the same teams and a nearby kickoff time already exists. Review it before importing.",
        });
        continue;
      }

      try {
        const result = await db.transaction(async (tx) => {
          const sport = await lockPredictionSport(
            tx,
            footballSport.id
          );

          if (!sport?.isActive) {
            return {
              created: null,
              reason: "Football sport is unavailable.",
            };
          }

          const currentHome = await tx.orm.public.Team
            .where({ id: homeTeam.id })
            .first();

          const currentAway = await tx.orm.public.Team
            .where({ id: awayTeam.id })
            .first();

          if (
            !currentHome?.isActive ||
            !currentAway?.isActive ||
            currentHome.sportId !== sport.id ||
            currentAway.sportId !== sport.id ||
            currentHome.id === currentAway.id ||
            currentHome.providerName !==
              verifiedFixture.providerName ||
            currentAway.providerName !==
              verifiedFixture.providerName ||
            currentHome.providerTeamId !==
              verifiedFixture.homeTeam.providerTeamId ||
            currentAway.providerTeamId !==
              verifiedFixture.awayTeam.providerTeamId
          ) {
            return {
              created: null,
              reason: "Selected teams are no longer eligible.",
            };
          }

          const currentMatches = await tx.orm.public.Match
            .where({ sportId: sport.id })
            .all();

          const providerDuplicate =
            await tx.orm.public.Match
              .where({
                providerName: "API_SPORTS_FOOTBALL",
                providerFixtureId: String(fixtureId),
              })
              .first();

          const legacyDuplicate =
            await tx.orm.public.Match
              .where({
                apiFootballFixtureId: fixtureId,
              })
              .first();

          if (providerDuplicate || legacyDuplicate) {
            return {
              created: null,
              reason: "Provider fixture already exists.",
            };
          }

          const duplicate = currentMatches.some((match) => {
            const sameTeams =
              (
                match.homeTeamId === currentHome.id &&
                match.awayTeamId === currentAway.id
              ) ||
              (
                match.homeTeamId === currentAway.id &&
                match.awayTeamId === currentHome.id
              );

            const existingTime =
              Date.parse(match.scheduledAt);

            return (
              sameTeams &&
              Number.isFinite(existingTime) &&
              Math.abs(existingTime - kickoffTime) <
                6 * 60 * 60 * 1000
            );
          });

          if (duplicate) {
            return {
              created: null,
              reason: "A nearby fixture already exists.",
            };
          }

          if (
            status !== "NS" ||
            !Number.isFinite(kickoffTime) ||
            kickoffTime <= Date.now()
          ) {
            return {
              created: null,
              reason: "Fixture must have a confirmed future kickoff.",
            };
          }

          if (
            !Number.isSafeInteger(fixtureId) ||
            fixtureId <= 0 ||
            fixtureId > 2147483647
          ) {
            return {
              created: null,
              reason: "Invalid provider fixture ID.",
            };
          }

          const now = Date.now();

          if (
            observedAt > now + 30000 ||
            now - observedAt > 60000
          ) {
            return {
              created: null,
              reason: "Provider verification has expired.",
            };
          }

          const created =
            await tx.orm.public.Match.create({
              sportId: sport.id,
              homeTeamId: currentHome.id,
              awayTeamId: currentAway.id,
              competition: fixture.league?.name ?? null,
              venue: fixture.fixture?.venue?.name ?? null,
              apiFootballFixtureId: fixtureId,
              providerName: "API_SPORTS_FOOTBALL",
              providerFixtureId: String(fixtureId),
              providerObservedAt:
                new Date(observedAt).toISOString(),
              matchDataSource: "API_FOOTBALL_IMPORT_PENDING",
              status: "SCHEDULED",
              scheduledAt: new Date(kickoff).toISOString(),
              predictionClosesAt:
                new Date(kickoff).toISOString(),
              homeScore: 0,
              awayScore: 0,
            });

          return {
            created,
            reason: null,
          };
        });

        if (!result.created) {
          skipped.push({
            fixtureId,
            reason: result.reason ??
              "Fixture could not be imported.",
          });
          continue;
        }

        const created = result.created;

        imported.push({
          fixtureId,
          matchId: created.id,
          homeTeam: homeName,
          awayTeam: awayName,
        });

        // Include successful creations in subsequent duplicate checks
        // within this same request.
        matches.push(created);
      } catch (error) {
        console.error(`Failed to import fixture ${fixtureId}:`, error);

        skipped.push({
          fixtureId,
          reason: "Database creation failed. Check server logs before retrying.",
        });
      }
    }

    return NextResponse.json({
      success: true,
      message: "Fixture import request completed.",
      requested: ids.length,
      importedCount: imported.length,
      skippedCount: skipped.length,
      imported,
      skipped,
      requestsRemaining,
      note: "Imported fixtures remain pending until competition, season and fixture verification is completed.",
    });
  } catch (error) {
    console.error("Fixture import failed:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Unable to import selected fixtures.",
      },
      { status: 500 }
    );
  }
}
