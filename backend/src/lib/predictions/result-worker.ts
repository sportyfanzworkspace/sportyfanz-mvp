import {
  validateResultFreshness,
} from "./result-freshness";

import {
  renewPredictionLease,
  verifyPredictionLease,
  type PredictionAutomationLease,
} from "./automation-lease";

import { db } from "@/lib/prisma";

import {
  prioritizeResultFixtures,
} from "./result-priority";

import {
  requestPersistentProvider,
} from "@/lib/discovery/sync/provider-service";

import {
  DiscoveryQuotaError,
} from "@/lib/discovery/providers/service";

import {
  SportsProviderError,
} from "@/lib/discovery/providers/client";

import {
  PredictionRequestBudget,
  PredictionRequestBudgetExceeded,
} from "@/lib/predictions/request-budget";

import {
  isFootballFixtureArray,
  normalizeFootballFixture,
} from "@/lib/predictions/adapters/football";

import {
  validateResultIdentity,
} from "./result-identity";

import {
  settleMatchPredictions,
} from "@/lib/predictions/settlement";

type ProviderFixture = {
  fixture?: {
    id?: number;
    date?: string;
    timestamp?: number;
    status?: {
      short?: string;
      long?: string;
      elapsed?: number | null;
      extra?: number | null;
    };
    venue?: {
      name?: string | null;
    };
  };
  league?: {
    name?: string;
  };
  goals?: {
    home?: number | null;
    away?: number | null;
  };
  score?: {
    halftime?: {
      home?: number | null;
      away?: number | null;
    };
  };
};

function isScore(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 0 &&
    value <= 20
  );
}

export type ResultSyncOptions = {
  mode?: "MANUAL" | "AUTOMATIC";
  budget?: PredictionRequestBudget;
  lease: PredictionAutomationLease;
};

export async function runPredictionResultSync(
  options: ResultSyncOptions
) {
    const mode = options.mode ?? "MANUAL";
    const apiKey = process.env.API_FOOTBALL_KEY;

    if (!apiKey) {
      throw new Error("PROVIDER_KEY_NOT_CONFIGURED");
    }

    // Only matches with an explicit provider fixture ID are eligible.
    const allMatches =
      await db.orm.public.Match
        .where({
          matchDataSource: "API_FOOTBALL",
        })
        .all();

    const eligibleMatches = allMatches.filter(
      (match) =>
        Number.isSafeInteger(match.apiFootballFixtureId) &&
        typeof match.apiFootballFixtureId === "number" &&
        match.apiFootballFixtureId > 0 &&
        match.matchDataSource === "API_FOOTBALL" &&
        match.status !== "FINISHED" &&
        match.status !== "CANCELLED"
    );

    const linkedMatches =
      mode === "AUTOMATIC"
        ? prioritizeResultFixtures(eligibleMatches)
        : eligibleMatches.sort((a, b) =>
            a.id - b.id
          );

    if (linkedMatches.length === 0) {
      return {
        success: true,
        message: "No API-Football-linked matches need syncing.",
        checked: 0,
        updated: 0,
        settledPredictions: 0,
        cancelledPredictions: 0,
        skipped: 0,
        requestsRemaining: null,
        eligibleFixtures: 0,
        providerRequests: 0,
        cachedResponses: 0,
        stoppedReason: null,
        failures: [],
      };
    }

    const matchesByFixtureId = new Map(
      linkedMatches.map((match) => [
        match.apiFootballFixtureId as number,
        match,
      ])
    );

    const fixtureIds = [...matchesByFixtureId.keys()];
    const batches: number[][] = [];

    // API-Football supports multiple fixture IDs per request.
    // Keep batches small and predictable.
    for (let i = 0; i < fixtureIds.length; i += 20) {
      batches.push(fixtureIds.slice(i, i + 20));
    }

    let updated = 0;
    let settledPredictions = 0;
    let cancelledPredictions = 0;
    let skipped = 0;
    let requestsRemaining: string | null = null;

    const failures: Array<{
      fixtureId: number;
      message: string;
    }> = [];

    const budget =
      options.budget ??
      new PredictionRequestBudget();

    const initialRequests = budget.consumed;

    let stoppedReason: string | null = null;
    let checked = 0;
    let cachedResponses = 0;

    for (const batch of batches) {
      if (budget.exhausted) {
        stoppedReason = "REQUEST_BUDGET_EXHAUSTED";
        break;
      }

      let providerFixtures: ProviderFixture[];
      let providerObservedAt: string;

      try {
        await renewPredictionLease(options.lease);

        const response =
          await requestPersistentProvider(
            "football",
            "/fixtures",
            { ids: batch.join("-") },
            isFootballFixtureArray,
            budget
          );

        if (response.source === "CACHE") {
          cachedResponses++;
        }

        if (response.quota?.dailyRemaining != null) {
          requestsRemaining = String(
            response.quota.dailyRemaining
          );
        }

        if (
          response.pagination &&
          response.pagination.total > 1
        ) {
          stoppedReason = "PAGINATED_RESPONSE";
          break;
        }

        providerObservedAt = response.fetchedAt;

        providerFixtures = response.data.filter(
          (item): item is ProviderFixture =>
            typeof item === "object" &&
            item !== null &&
            !Array.isArray(item)
        );

        checked += batch.length;

      } catch (error) {
        if (
          error instanceof
            PredictionRequestBudgetExceeded
        ) {
          stoppedReason =
            "REQUEST_BUDGET_EXHAUSTED";

        } else if (
          error instanceof DiscoveryQuotaError
        ) {
          stoppedReason =
            "PROVIDER_QUOTA_BLOCKED";

        } else if (
          error instanceof SportsProviderError
        ) {
          stoppedReason = error.code;

        } else {
          stoppedReason =
            "PROVIDER_REQUEST_FAILED";
        }

        for (const fixtureId of batch) {
          failures.push({
            fixtureId,
            message: stoppedReason,
          });
        }

        break;
      }

      const fixturesById =
        new Map<number, ProviderFixture>();

      const duplicateFixtureIds =
        new Set<number>();

      for (const fixture of providerFixtures) {
        const fixtureId = fixture.fixture?.id;

        if (
          typeof fixtureId !== "number" ||
          !Number.isSafeInteger(fixtureId) ||
          fixtureId <= 0 ||
          !batch.includes(fixtureId)
        ) {
          continue;
        }

        if (duplicateFixtureIds.has(fixtureId)) {
          continue;
        }

        if (fixturesById.has(fixtureId)) {
          fixturesById.delete(fixtureId);
          duplicateFixtureIds.add(fixtureId);
          continue;
        }

        fixturesById.set(fixtureId, fixture);
      }

      for (const fixtureId of duplicateFixtureIds) {
        failures.push({
          fixtureId,
          message: "Duplicate provider fixture response.",
        });
      }

      for (const fixtureId of batch) {
        const fixture = fixturesById.get(fixtureId);
        const match = matchesByFixtureId.get(fixtureId);

        if (!fixture || !match) {
          skipped += 1;
          continue;
        }

        const normalized =
          normalizeFootballFixture(fixture);

        if (normalized.valid === false) {
          skipped += 1;

          failures.push({
            fixtureId,
            message: normalized.reason,
          });

          continue;
        }

        const normalizedFixture =
          normalized.fixture;

        const nextStatus =
          normalizedFixture.status;

        const scheduledAt =
          normalizedFixture.scheduledAt;

        const goalsHome =
          normalizedFixture.homeScore;

        const goalsAway =
          normalizedFixture.awayScore;

        const finalScoreIsValid =
          isScore(goalsHome) && isScore(goalsAway);

        // Never mark a fixture finished without a confirmed score.
        if (nextStatus === "FINISHED" && !finalScoreIsValid) {
          skipped += 1;
          continue;
        }

        try {
          await renewPredictionLease(options.lease);

          const result = await db.transaction(async (tx) => {
            await verifyPredictionLease(
              tx,
              options.lease
            );

            // Re-read inside the transaction so an already-finished
            // match is not settled a second time.
            const current = await tx.orm.public.Match
              .where({ id: match.id })
              .update({ id: match.id });

            if (
              !current ||
              current.apiFootballFixtureId !== fixtureId ||
              current.matchDataSource !== "API_FOOTBALL"
            ) {
              return {
                changed: false,
                settled: 0,
                cancelled: 0,
              };
            }

            // A final match is immutable through this sync route.
            // Corrections should be reviewed separately.
            if (
              current.status === "FINISHED" ||
              current.status === "CANCELLED"
            ) {
              return {
                changed: false,
                settled: 0,
                cancelled: 0,
              };
            }

            const sport =
              await tx.orm.public.Sport
                .where({ id: current.sportId })
                .first();

            const homeTeam =
              await tx.orm.public.Team
                .where({ id: current.homeTeamId })
                .first();

            const awayTeam =
              await tx.orm.public.Team
                .where({ id: current.awayTeamId })
                .first();

            if (
              !sport ||
              !homeTeam ||
              !awayTeam ||
              homeTeam.sportId !== current.sportId ||
              awayTeam.sportId !== current.sportId
            ) {
              failures.push({
                fixtureId,
                message: "INVALID_STORED_MATCH_IDENTITY",
              });

              return {
                changed: false,
                settled: 0,
                cancelled: 0,
              };
            }

            const identity = validateResultIdentity(
              {
                sportSlug: sport.slug,
                providerName: current.providerName,
                providerFixtureId:
                  current.providerFixtureId,
                apiFootballFixtureId:
                  current.apiFootballFixtureId,
                homeProviderName:
                  homeTeam.providerName,
                awayProviderName:
                  awayTeam.providerName,
                homeProviderTeamId:
                  homeTeam.providerTeamId,
                awayProviderTeamId:
                  awayTeam.providerTeamId,
              },
              normalizedFixture
            );

            if (identity.valid === false) {
              failures.push({
                fixtureId,
                message: identity.reason,
              });

              return {
                changed: false,
                settled: 0,
                cancelled: 0,
              };
            }

            // Verify linked competition identity.
            // Older matches without a season link retain
            // their existing fixture and team verification.
            if (current.competitionSeasonId != null) {
              const season =
                await tx.orm.public.CompetitionSeason
                  .where({
                    id: current.competitionSeasonId,
                  })
                  .first();

              const competition = season
                ? await tx.orm.public.Competition
                    .where({
                      id: season.competitionId,
                    })
                    .first()
                : null;

              if (
                !season ||
                !competition ||
                competition.sportId !== current.sportId ||
                competition.providerName !==
                  normalizedFixture.providerName ||
                !competition.providerLeagueId ||
                competition.providerLeagueId !==
                  normalizedFixture.providerCompetitionId ||
                !season.providerSeason ||
                season.providerSeason !==
                  normalizedFixture.providerSeason
              ) {
                failures.push({
                  fixtureId,
                  message: "COMPETITION_SEASON_MISMATCH",
                });

                return {
                  changed: false,
                  settled: 0,
                  cancelled: 0,
                };
              }
            }

            const freshness = validateResultFreshness({
              currentStatus: current.status,
              nextStatus,
              previousObservedAt:
                current.providerObservedAt ?? null,
              incomingObservedAt: providerObservedAt,
              scheduledAt,
            });

            if (freshness.accepted === false) {
              if (
                freshness.reason !==
                  "STALE_PROVIDER_OBSERVATION"
              ) {
                failures.push({
                  fixtureId,
                  message: freshness.reason,
                });
              }

              return {
                changed: false,
                settled: 0,
                cancelled: 0,
              };
            }

            const updates: Record<string, unknown> = {
              scheduledAt,
              status: nextStatus,
              providerObservedAt,
            };

            const venue =
              normalizedFixture.venue;

            const competition =
              normalizedFixture.competitionName;

            if (typeof venue === "string" && venue.trim()) {
              updates.venue = venue.trim();
            }

            if (
              typeof competition === "string" &&
              competition.trim()
            ) {
              updates.competition = competition.trim();
            }

            if (finalScoreIsValid) {
              updates.homeScore = goalsHome;
              updates.awayScore = goalsAway;
            }

            const halfTimeHome = fixture.score?.halftime?.home;
            const halfTimeAway = fixture.score?.halftime?.away;

            if (
              isScore(halfTimeHome) &&
              isScore(halfTimeAway)
            ) {
              updates.homeHalfTimeScore = halfTimeHome;
              updates.awayHalfTimeScore = halfTimeAway;
            }

            const timestamp = fixture.fixture?.timestamp;

            if (
              (nextStatus === "LIVE" ||
                nextStatus === "HALF_TIME") &&
              !current.startedAt
            ) {
              updates.startedAt =
                typeof timestamp === "number" &&
                Number.isSafeInteger(timestamp) &&
                timestamp > 0 &&
                Number.isFinite(
                  new Date(timestamp * 1000).getTime()
                )
                  ? new Date(timestamp * 1000).toISOString()
                  : new Date().toISOString();
            }

            if (
              nextStatus === "FINISHED" ||
              nextStatus === "CANCELLED"
            ) {
              updates.endedAt = new Date().toISOString();
            }

            const existingDeadline = Math.min(
              Date.parse(current.scheduledAt),
              Date.parse(
                current.predictionClosesAt ??
                current.scheduledAt
              )
            );

            // Provider rescheduling must never reopen
            // an already expired prediction opportunity.
            if (
              !current.predictionsClosedAt &&
              (
                current.status !== "SCHEDULED" ||
                nextStatus !== "SCHEDULED" ||
                !Number.isFinite(existingDeadline) ||
                existingDeadline <= Date.now() ||
                Date.parse(scheduledAt) <= Date.now()
              )
            ) {
              updates.predictionsClosedAt =
                new Date().toISOString();
            }

            await tx.orm.public.Match
              .where({ id: current.id })
              .update(updates);

            let settled = 0;
            let cancelled = 0;

            if (nextStatus === "FINISHED") {
              if (
                !isScore(goalsHome) ||
                !isScore(goalsAway)
              ) {
                throw new Error("FINAL_SCORE_REQUIRED");
              }

              const settlement =
                await settleMatchPredictions(tx, {
                  matchId: current.id,
                  sportSlug: "football",
                  status: "FINISHED",
                  homeScore: goalsHome,
                  awayScore: goalsAway,
                });

              settled = settlement.settled;
            }

            if (nextStatus === "CANCELLED") {
              const settlement =
                await settleMatchPredictions(tx, {
                  matchId: current.id,
                  sportSlug: "football",
                  status: "CANCELLED",
                });

              cancelled = settlement.cancelled;
            }

            return {
              changed: true,
              settled,
              cancelled,
            };
          });

          if (result.changed) updated += 1;
          settledPredictions += result.settled;
          cancelledPredictions += result.cancelled;
        } catch (error) {
          console.error(
            `Fixture sync failed for ${fixtureId}:`,
            error
          );

          failures.push({
            fixtureId,
            message: "Database update failed.",
          });
        }
      }
    }

    return {
      success:
        failures.length === 0 &&
        stoppedReason === null,
      message:
        failures.length > 0
          ? "Sync completed with some fixture errors."
          : "Fixture sync completed.",
      checked,
      eligibleFixtures: fixtureIds.length,
      providerRequests:
        budget.consumed - initialRequests,
      cachedResponses,
      stoppedReason,
      updated,
      settledPredictions,
      cancelledPredictions,
      skipped,
      failures,
      requestsRemaining,
    };
}
