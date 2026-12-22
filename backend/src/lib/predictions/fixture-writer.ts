import {
  verifyPredictionLease,
  type PredictionAutomationLease,
} from "./automation-lease";

import { db } from "@/lib/prisma";
import {
  validateResultIdentity,
} from "./result-identity";

import type {
  NormalizedPredictionFixture,
} from "./fixture-types";

import {
  checkFixtureEligibility,
  findDuplicateFixture,
} from "./fixture-eligibility";

import {
  resolvePredictionTeams,
} from "./team-resolution";

import {
  lockPredictionSport,
} from "./fixture-lock";

import {
  isPredictionAutomationEnabled,
  PREDICTION_FIXTURE_CAPABILITIES,
} from "./config";

export type FixtureWriteResult =
  | {
      status: "CREATED";
      matchId: number;
    }
  | {
      status: "RECONCILED";
      matchId: number;
    }
  | {
      status: "SKIPPED";
      reason: string;
      matchId?: number;
    }
  | {
      status: "DEFERRED";
      reason: string;
      matchId?: number;
    };

export async function createAutomaticFixture(
  fixture: NormalizedPredictionFixture,
  lease: PredictionAutomationLease,
  providerObservedAt: string,
  pendingMatchId?: number,
  mode: "AUTOMATIC" | "ADMIN_VERIFICATION" = "AUTOMATIC"
): Promise<FixtureWriteResult> {
  const observedAt = Date.parse(providerObservedAt);

  const maxObservationAgeMs =
    mode === "ADMIN_VERIFICATION"
      ? 60000
      : 30 * 60 * 1000;

  const isObservationFresh = (now: number): boolean =>
    Number.isFinite(observedAt) &&
    observedAt <= now + 30000 &&
    now - observedAt <= maxObservationAgeMs;

  if (
    pendingMatchId !== undefined &&
    (
      !Number.isSafeInteger(pendingMatchId) ||
      pendingMatchId <= 0 ||
      pendingMatchId > 2147483647
    )
  ) {
    return {
      status: "SKIPPED",
      reason: "INVALID_PENDING_MATCH_ID",
    };
  }

  if (!isObservationFresh(Date.now())) {
    return {
      status: "SKIPPED",
      reason: "INVALID_OR_EXPIRED_PROVIDER_OBSERVATION",
    };
  }

  if (
    mode === "ADMIN_VERIFICATION" &&
    pendingMatchId === undefined
  ) {
    return {
      status: "SKIPPED",
      reason: "PENDING_MATCH_ID_REQUIRED",
    };
  }

  if (
    mode === "AUTOMATIC" &&
    !isPredictionAutomationEnabled()
  ) {
    return {
      status: "SKIPPED",
      reason: "AUTOMATION_DISABLED",
    };
  }

  // Football is the first implemented fixture adapter.
  // Other sports remain disabled until verified.
  if (
    fixture.sportSlug !== "football" ||
    fixture.providerName !== "API_SPORTS_FOOTBALL" ||
    (
      mode === "AUTOMATIC" &&
      !PREDICTION_FIXTURE_CAPABILITIES.football.adapterReady
    )
  ) {
    return {
      status: "SKIPPED",
      reason: "FIXTURE_ADAPTER_NOT_ENABLED",
    };
  }

  const eligibility =
    checkFixtureEligibility(fixture);

  if (eligibility.eligible === false) {
    return {
      status: "SKIPPED",
      reason: eligibility.reason,
    };
  }

  if (
    !/^[1-9][0-9]*$/.test(
      fixture.providerFixtureId
    )
  ) {
    return {
      status: "SKIPPED",
      reason: "INVALID_FOOTBALL_FIXTURE_ID",
    };
  }

  const legacyFixtureId =
    Number(fixture.providerFixtureId);

  if (
    !Number.isSafeInteger(legacyFixtureId) ||
    legacyFixtureId > 2147483647
  ) {
    return {
      status: "SKIPPED",
      reason: "INVALID_FOOTBALL_FIXTURE_ID",
    };
  }

  return db.transaction(async (
    tx
  ): Promise<FixtureWriteResult> => {
    await verifyPredictionLease(tx, lease);

    const sport = await tx.orm.public.Sport
      .where({ slug: fixture.sportSlug })
      .first();

    if (!sport?.isActive) {
      return {
        status: "DEFERRED",
        reason: "SPORT_UNAVAILABLE",
      };
    }

    const lockedSport =
      await lockPredictionSport(tx, sport.id);

    if (!lockedSport?.isActive) {
      return {
        status: "DEFERRED",
        reason: "SPORT_UNAVAILABLE",
      };
    }

    if (
      !fixture.providerCompetitionId ||
      !fixture.providerSeason
    ) {
      return {
        status: "DEFERRED",
        reason: "COMPETITION_SEASON_UNAVAILABLE",
      };
    }

    const competition =
      await tx.orm.public.Competition
        .where({
          providerName: fixture.providerName,
          providerLeagueId:
            fixture.providerCompetitionId,
        })
        .first();

    if (
      !competition ||
      competition.sportId !== sport.id ||
      !competition.isActive ||
      competition.dataSource !== "PROVIDER" ||
      competition.publicationStatus !== "PUBLISHED"
    ) {
      return {
        status: "DEFERRED",
        reason: "COMPETITION_UNAVAILABLE",
      };
    }

    const seasons =
      await tx.orm.public.CompetitionSeason
        .where({
          competitionId: competition.id,
          providerSeason: fixture.providerSeason,
          isCurrent: true,
        })
        .all();

    if (seasons.length !== 1) {
      return {
        status: "DEFERRED",
        reason: "COMPETITION_SEASON_UNRESOLVED",
      };
    }

    const competitionSeason = seasons[0];

    const teams = await tx.orm.public.Team
      .where({
        sportId: sport.id,
        providerName: fixture.providerName,
      })
      .all();

    const resolution =
      resolvePredictionTeams(
        fixture,
        sport.id,
        teams
      );

    if (resolution.resolved === false) {
      return {
        status: "DEFERRED",
        reason: resolution.reason,
      };
    }

    const providerMatch =
      await tx.orm.public.Match
        .where({
          providerName: fixture.providerName,
          providerFixtureId:
            fixture.providerFixtureId,
        })
        .first();

    const legacyMatch =
      await tx.orm.public.Match
        .where({
          apiFootballFixtureId: legacyFixtureId,
        })
        .first();

    // Conflicting identities must never be merged
    // automatically.

    if (
      providerMatch &&
      legacyMatch &&
      providerMatch.id !== legacyMatch.id
    ) {
      return {
        status: "DEFERRED",
        reason: "CONFLICTING_PROVIDER_FIXTURE_IDENTITIES",
      };
    }

    const existingMatch =
      providerMatch ?? legacyMatch;

    if (
      pendingMatchId === undefined &&
      existingMatch?.matchDataSource ===
        "API_FOOTBALL_IMPORT_PENDING"
    ) {
      pendingMatchId = existingMatch.id;
    }

    if (
      providerMatch &&
      providerMatch.id !== pendingMatchId
    ) {
      return {
        status: "SKIPPED",
        reason: "EXISTING_PROVIDER_FIXTURE",
        matchId: providerMatch.id,
      };
    }

    if (
      legacyMatch &&
      legacyMatch.id !== pendingMatchId
    ) {
      return {
        status: "SKIPPED",
        reason: "EXISTING_LEGACY_FIXTURE",
        matchId: legacyMatch.id,
      };
    }

    const matches = await tx.orm.public.Match
      .where({ sportId: sport.id })
      .all();

    const duplicate = findDuplicateFixture(
      fixture,
      matches.filter(
        (match) => match.id !== pendingMatchId
      ),
      sport.id,
      resolution.homeTeamId,
      resolution.awayTeamId
    );

    if (duplicate) {
      return {
        status: "SKIPPED",
        reason: "POTENTIAL_DUPLICATE_FIXTURE",
        matchId: duplicate.id,
      };
    }

    // Revalidate eligibility after acquiring the lock
    // and immediately before creating the match.
    const finalEligibility =
      checkFixtureEligibility(fixture);

    if (finalEligibility.eligible === false) {
      return {
        status: "SKIPPED",
        reason: finalEligibility.reason,
      };
    }

    if (pendingMatchId !== undefined) {
      // Lock without changing fixture data or updatedAt.
      const lockPlan = db.raw.sql`
        SELECT "id"
        FROM public.matches
        WHERE "id" = ${pendingMatchId}
        FOR UPDATE
      `.returnsRow({
        id: "pg/int4@1",
      }).build();

      let pendingLocked = false;

      for await (const row of tx.query(lockPlan)) {
        if (row.id === pendingMatchId) {
          pendingLocked = true;
        }
      }

      const pending = pendingLocked
        ? await tx.orm.public.Match
            .where({ id: pendingMatchId })
            .first()
        : null;

      if (
        !pending ||
        pending.sportId !== sport.id ||
        pending.matchDataSource !==
          "API_FOOTBALL_IMPORT_PENDING"
      ) {
        return {
          status: "SKIPPED",
          reason: "PENDING_MATCH_UNAVAILABLE",
        };
      }

      if (
        pending.status !== "SCHEDULED" ||
        pending.predictionsClosedAt != null
      ) {
        return {
          status: "SKIPPED",
          reason: "PENDING_MATCH_LOCKED",
        };
      }

      if (
        pending.homeTeamId !== resolution.homeTeamId ||
        pending.awayTeamId !== resolution.awayTeamId
      ) {
        return {
          status: "DEFERRED",
          reason: "STORED_TEAM_IDENTITY_MISMATCH",
        };
      }

      const home = teams.find(
        (team) => team.id === pending.homeTeamId
      );

      const away = teams.find(
        (team) => team.id === pending.awayTeamId
      );

      const identity = validateResultIdentity(
        {
          sportSlug: sport.slug,
          providerName: pending.providerName,
          providerFixtureId: pending.providerFixtureId,
          apiFootballFixtureId:
            pending.apiFootballFixtureId,
          homeProviderName: home?.providerName ?? null,
          awayProviderName: away?.providerName ?? null,
          homeProviderTeamId: home?.providerTeamId ?? null,
          awayProviderTeamId: away?.providerTeamId ?? null,
        },
        fixture
      );

      if (identity.valid === false) {
        return {
          status: "DEFERRED",
          reason: identity.reason,
        };
      }

      if (
        pending.competitionSeasonId != null &&
        pending.competitionSeasonId !== competitionSeason.id
      ) {
        return {
          status: "DEFERRED",
          reason: "COMPETITION_SEASON_MISMATCH",
        };
      }

      const previousObservation =
        pending.providerObservedAt == null
          ? null
          : Date.parse(pending.providerObservedAt);

      if (
        previousObservation !== null &&
        (
          !Number.isFinite(previousObservation) ||
          observedAt <= previousObservation
        )
      ) {
        return {
          status: "SKIPPED",
          reason: "STALE_PROVIDER_OBSERVATION",
        };
      }

      // Pending imports with historical participation
      // require separate administrator review.
      const existingPrediction =
        await tx.orm.public.Prediction
          .where({ matchId: pending.id })
          .first();

      if (existingPrediction) {
        return {
          status: "DEFERRED",
          reason: "EXISTING_PREDICTIONS_REQUIRE_REVIEW",
        };
      }

      const closingTime = Math.min(
        Date.parse(pending.scheduledAt),
        Date.parse(
          pending.predictionClosesAt ??
            pending.scheduledAt
        ),
        Date.parse(fixture.scheduledAt)
      );

      const now = Date.now();

      if (
        !Number.isFinite(closingTime) ||
        closingTime <= now
      ) {
        return {
          status: "SKIPPED",
          reason: "PREDICTION_DEADLINE_EXPIRED",
        };
      }

      if (!isObservationFresh(now)) {
        return {
          status: "SKIPPED",
          reason: "EXPIRED_PROVIDER_OBSERVATION",
        };
      }

      const eligibility =
        checkFixtureEligibility(fixture, now);

      if (eligibility.eligible === false) {
        return {
          status: "SKIPPED",
          reason: eligibility.reason,
        };
      }

      await tx.orm.public.Match
        .where({ id: pending.id })
        .update({
          competition: competition.name,
          competitionSeasonId: competitionSeason.id,
          venue: fixture.venue,
          providerName: fixture.providerName,
          providerFixtureId: fixture.providerFixtureId,
          apiFootballFixtureId: legacyFixtureId,
          providerObservedAt:
            new Date(observedAt).toISOString(),
          matchDataSource: "API_FOOTBALL",
          scheduledAt: fixture.scheduledAt,
          predictionClosesAt:
            new Date(closingTime).toISOString(),
        });

      return {
        status: "RECONCILED",
        matchId: pending.id,
      };
    }

    // Administrator verification must never create a fixture.
    if (mode === "ADMIN_VERIFICATION") {
      return {
        status: "SKIPPED",
        reason: "ADMIN_VERIFICATION_CANNOT_CREATE_FIXTURE",
      };
    }

    // Recheck freshness after transaction lock acquisition.
    if (!isObservationFresh(Date.now())) {
      return {
        status: "SKIPPED",
        reason: "EXPIRED_PROVIDER_OBSERVATION",
      };
    }

    const match =
      await tx.orm.public.Match.create({
        sportId: sport.id,
        homeTeamId: resolution.homeTeamId,
        awayTeamId: resolution.awayTeamId,
        competition: competition.name,
        competitionSeasonId: competitionSeason.id,
        venue: fixture.venue,
        providerName: fixture.providerName,
        providerFixtureId:
          fixture.providerFixtureId,
        apiFootballFixtureId: legacyFixtureId,
        providerObservedAt:
          new Date(observedAt).toISOString(),
        matchDataSource: "API_FOOTBALL",
        status: "SCHEDULED",
        scheduledAt: fixture.scheduledAt,
        predictionClosesAt: fixture.scheduledAt,
        homeScore: 0,
        awayScore: 0,
      });

    return {
      status: "CREATED",
      matchId: match.id,
    };
  });
}
