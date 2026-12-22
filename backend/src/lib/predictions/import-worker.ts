import {
  renewPredictionLease,
  type PredictionAutomationLease,
} from "./automation-lease";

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
  isPredictionAutomationEnabled,
  PREDICTION_FIXTURE_CAPABILITIES,
  PREDICTION_AUTOMATION_POLICY,
} from "./config";

import {
  loadFootballCompetitionTargets,
} from "./competition-targets";

import {
  rotatePredictionCompetitions,
} from "./competition-rotation";

import {
  createFootballFixtureQueries,
  selectUpcomingPredictionFixtures,
} from "./import-planner";

import {
  PredictionRequestBudget,
  PredictionRequestBudgetExceeded,
} from "./request-budget";

import {
  isFootballFixtureArray,
  normalizeFootballFixture,
} from "./adapters/football";

import {
  createAutomaticFixture,
} from "./fixture-writer";

import type {
  NormalizedPredictionFixture,
} from "./fixture-types";

export type PredictionImportOptions = {
  budget?: PredictionRequestBudget;
  lease: PredictionAutomationLease;
};

export async function runPredictionImport(
  options: PredictionImportOptions
) {
  const summary = {
    enabled: isPredictionAutomationEnabled(),
    adapterReady:
      PREDICTION_FIXTURE_CAPABILITIES.football.adapterReady,
    competitions: 0,
    queriesCompleted: 0,
    cachedResponses: 0,
    providerRequests: 0,
    fixturesReceived: 0,
    invalidFixtures: 0,
    selectedFixtures: 0,
    created: 0,
    reconciled: 0,
    skipped: 0,
    deferred: 0,
    failed: 0,
    stoppedReason: null as string | null,
    reasons: {} as Record<string, number>,
  };

  function countReason(reason: string) {
    summary.reasons[reason] =
      (summary.reasons[reason] ?? 0) + 1;
  }

  if (!summary.enabled) {
    summary.stoppedReason = "AUTOMATION_DISABLED";
    return summary;
  }

  if (!summary.adapterReady) {
    summary.stoppedReason = "ADAPTER_NOT_ENABLED";
    return summary;
  }

  const now = Date.now();

  const budget =
    options.budget ??
    new PredictionRequestBudget();

  const initialRequests = budget.consumed;

  const targets =
    await loadFootballCompetitionTargets();

  summary.competitions = targets.length;

  const rotated =
    rotatePredictionCompetitions(targets, now);

  const queries =
    createFootballFixtureQueries(rotated, now);

  if (!queries.length) {
    summary.stoppedReason =
      "NO_ELIGIBLE_COMPETITIONS";

    return summary;
  }

  const fixtures: NormalizedPredictionFixture[] = [];

  const observations =
    new Map<NormalizedPredictionFixture, string>();

  // Bound the number of queries examined per run,
  // including queries served from cache.
  const selectedQueries = queries.slice(
    0,
    PREDICTION_AUTOMATION_POLICY.maxProviderRequestsPerRun
  );

  for (const query of selectedQueries) {
    if (budget.exhausted) {
      summary.stoppedReason =
        "REQUEST_BUDGET_EXHAUSTED";
      break;
    }

    try {
      await renewPredictionLease(options.lease);

      const response =
        await requestPersistentProvider(
          "football",
          "/fixtures",
          { ...query },
          isFootballFixtureArray,
          budget
        );

      summary.queriesCompleted++;

      if (response.source === "CACHE") {
        summary.cachedResponses++;
      }

      summary.fixturesReceived +=
        response.data.length;

      // Do not import incomplete paginated results.
      if (
        response.pagination &&
        response.pagination.total > 1
      ) {
        countReason("PAGINATED_RESPONSE");
        continue;
      }

      for (const item of response.data) {
        const result =
          normalizeFootballFixture(item);

        if (result.valid === false) {
          summary.invalidFixtures++;
          countReason(result.reason);
          continue;
        }

        const fixture = result.fixture;

        if (
          fixture.providerCompetitionId !==
            String(query.league) ||
          fixture.providerSeason !==
            String(query.season)
        ) {
          summary.invalidFixtures++;

          countReason(
            "COMPETITION_SEASON_MISMATCH"
          );

          continue;
        }

        const observedAt =
          Date.parse(response.fetchedAt);

        if (
          !Number.isFinite(observedAt) ||
          observedAt > Date.now() + 30000
        ) {
          summary.invalidFixtures++;
          countReason("INVALID_PROVIDER_OBSERVATION");
          continue;
        }

        observations.set(
          fixture,
          response.fetchedAt
        );

        fixtures.push(fixture);
      }

    } catch (error) {
      if (
        error instanceof
          PredictionRequestBudgetExceeded
      ) {
        summary.stoppedReason =
          "REQUEST_BUDGET_EXHAUSTED";

      } else if (
        error instanceof DiscoveryQuotaError
      ) {
        summary.stoppedReason =
          "PROVIDER_QUOTA_BLOCKED";

      } else if (
        error instanceof SportsProviderError
      ) {
        summary.stoppedReason = error.code;

      } else {
        summary.stoppedReason =
          "PROVIDER_REQUEST_FAILED";
      }

      break;
    }
  }

  summary.providerRequests =
    budget.consumed - initialRequests;

  const selected =
    selectUpcomingPredictionFixtures(
      fixtures,
      Date.now()
    );

  summary.selectedFixtures = selected.length;

  // Bound database work independently of the
  // number of successfully created fixtures.
  const maximumCandidates =
    PREDICTION_AUTOMATION_POLICY.maxFixturesPerImport * 5;

  let candidatesExamined = 0;

  for (const fixture of selected) {
    if (
      summary.created + summary.reconciled >=
        PREDICTION_AUTOMATION_POLICY.maxFixturesPerImport
    ) {
      countReason("FIXTURE_WRITE_LIMIT_REACHED");
      break;
    }

    if (candidatesExamined >= maximumCandidates) {
      countReason("CANDIDATE_SCAN_LIMIT_REACHED");
      break;
    }

    candidatesExamined++;

    try {
      await renewPredictionLease(options.lease);

      const providerObservedAt =
        observations.get(fixture);

      if (!providerObservedAt) {
        summary.skipped++;
        countReason("MISSING_PROVIDER_OBSERVATION");
        continue;
      }

      const result =
        await createAutomaticFixture(
          fixture,
          options.lease,
          providerObservedAt
        );

      if (result.status === "CREATED") {
        summary.created++;

      } else if (result.status === "RECONCILED") {
        summary.reconciled++;

      } else if (result.status === "DEFERRED") {
        summary.deferred++;
        countReason(result.reason);

      } else {
        summary.skipped++;
        countReason(result.reason);
      }

    } catch {
      summary.failed++;
      countReason("FIXTURE_WRITE_FAILED");

      // Stop on unexpected database failures.
      summary.stoppedReason =
        "FIXTURE_WRITE_FAILED";

      break;
    }
  }

  return summary;
}
