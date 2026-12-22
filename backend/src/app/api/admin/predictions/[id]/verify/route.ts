import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/admin/require-admin";
import { db } from "@/lib/prisma";

import {
  acquirePredictionLease,
  renewPredictionLease,
  releasePredictionLease,
} from "@/lib/predictions/automation-lease";

import {
  requestInteractiveProvider,
} from "@/lib/discovery/sync/interactive-provider";

import {
  normalizeFootballFixture,
} from "@/lib/predictions/adapters/football";

import {
  createAutomaticFixture,
} from "@/lib/predictions/fixture-writer";

import {
  DiscoveryQuotaError,
} from "@/lib/discovery/providers/service";

import {
  SportsProviderError,
} from "@/lib/discovery/providers/client";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ id: string }>;
};

export async function POST(
  _request: Request,
  context: RouteContext
) {
  try {
    const auth = await requirePermission(
      "predictions:manage"
    );

    if (!auth.authorized) {
      return auth.response;
    }

    const { id: rawId } = await context.params;
    const id = Number(rawId);

    if (
      !/^[1-9][0-9]*$/.test(rawId) ||
      !Number.isSafeInteger(id) ||
      id > 2147483647
    ) {
      return NextResponse.json(
        { error: "Invalid match ID." },
        { status: 400 }
      );
    }

    const lease = await acquirePredictionLease();

    if (!lease) {
      return NextResponse.json(
        {
          error: "Prediction processing is already running.",
          code: "PREDICTION_PROCESSING_BUSY",
        },
        { status: 409 }
      );
    }

    try {
      const match = await db.orm.public.Match
        .where({ id })
        .first();

      if (!match) {
        return NextResponse.json(
          { error: "Match not found." },
          { status: 404 }
        );
      }

      if (
        match.matchDataSource !==
          "API_FOOTBALL_IMPORT_PENDING" ||
        match.status !== "SCHEDULED" ||
        match.predictionsClosedAt !== null
      ) {
        return NextResponse.json(
          {
            error: "Match is not eligible for verification.",
          },
          { status: 409 }
        );
      }

      const deadline = Math.min(
        Date.parse(match.scheduledAt),
        Date.parse(
          match.predictionClosesAt ??
          match.scheduledAt
        )
      );

      if (
        !Number.isFinite(deadline) ||
        deadline <= Date.now()
      ) {
        return NextResponse.json(
          { error: "Prediction deadline has expired." },
          { status: 409 }
        );
      }

      const sport = await db.orm.public.Sport
        .where({ id: match.sportId })
        .first();

      if (
        !sport ||
        !sport.isActive ||
        sport.slug !== "football"
      ) {
        return NextResponse.json(
          { error: "Unsupported fixture sport." },
          { status: 409 }
        );
      }

      const fixtureId = match.apiFootballFixtureId;

      if (
        typeof fixtureId !== "number" ||
        !Number.isSafeInteger(fixtureId) ||
        fixtureId <= 0 ||
        fixtureId > 2147483647 ||
        (
          match.providerName !== null &&
          match.providerName !== "API_SPORTS_FOOTBALL"
        ) ||
        (
          match.providerFixtureId !== null &&
          match.providerFixtureId !== String(fixtureId)
        )
      ) {
        return NextResponse.json(
          { error: "Conflicting or missing fixture identity." },
          { status: 409 }
        );
      }

      await renewPredictionLease(lease);

      const response = await requestInteractiveProvider(
        "football",
        "/fixtures",
        {
          id: fixtureId,
          timezone: "UTC",
        }
      );

      if (
        response.data.length !== 1 ||
        (response.pagination?.total ?? 1) > 1
      ) {
        return NextResponse.json(
          { error: "Provider fixture verification is incomplete." },
          { status: 502 }
        );
      }

      const normalized = normalizeFootballFixture(
        response.data[0]
      );

      if (
        normalized.valid === false ||
        normalized.fixture.providerFixtureId !==
          String(fixtureId)
      ) {
        return NextResponse.json(
          { error: "Provider fixture identity could not be verified." },
          { status: 502 }
        );
      }

      await renewPredictionLease(lease);

      const result = await createAutomaticFixture(
        normalized.fixture,
        lease,
        response.fetchedAt,
        id,
        "ADMIN_VERIFICATION"
      );

      if (result.status !== "RECONCILED") {
        return NextResponse.json(
          {
            success: false,
            error: "Fixture remains pending verification.",
            code:
              "reason" in result
                ? result.reason
                : "UNEXPECTED_VERIFICATION_RESULT",
          },
          { status: 409 }
        );
      }

      return NextResponse.json({
        success: true,
        matchId: result.matchId,
        message: "Fixture verified successfully.",
      });

    } finally {
      try {
        await releasePredictionLease(lease);
      } catch {
        console.error(
          "Prediction verification lease release failed."
        );
      }
    }

  } catch (error) {
    if (
      error instanceof DiscoveryQuotaError ||
      error instanceof SportsProviderError
    ) {
      return NextResponse.json(
        {
          error: "Provider verification is temporarily unavailable.",
        },
        { status: 503 }
      );
    }

    console.error("Prediction verification failed.");

    return NextResponse.json(
      { error: "Unable to verify fixture." },
      { status: 500 }
    );
  }
}
