import {
  renewProviderQuota,
} from "./quota-renewal";

import {
  resolveQuotaKey,
} from "./quota-identity";

import {
  requestSportsProvider,
  SportsProviderError,
  type ProviderParameters,
} from "../providers/client";

import {
  getApiSportsProvider,
} from "../providers/config";

import {
  getDiscoveryCacheTtl,
} from "../providers/cache";

import {
  PREDICTION_AUTOMATION_POLICY,
} from "../../predictions/config";

import {
  DiscoveryQuotaError,
  type DiscoveryProviderResult,
} from "../providers/service";

import {
  acquirePersistentQuota,
  finishPersistentQuota,
  type ProviderRequestPriority,
} from "./quota";

import {
  persistentCacheKey,
  readPersistentCache,
  writePersistentCache,
} from "./cache";

const APPROVED_ENDPOINTS = new Set([
  "/countries",
  "/leagues",
  "/competitions",
  "/teams",
  "/players",
  "/players/profiles",
  "/players/squads",
  "/players/statistics",
  "/squads",
  "/transfers",
  "/standings",
]);

export async function requestPersistentProvider<T>(
  sport: string,
  endpoint: string,
  parameters: ProviderParameters,
  validateData: (value: unknown) => value is T,
  requestBudget?: {
    readonly exhausted: boolean;
    consume(): void;
  },
  priority: ProviderRequestPriority = "BACKGROUND"
): Promise<DiscoveryProviderResult<T>> {
  const config = getApiSportsProvider(sport);

  if (!config) {
    throw new SportsProviderError(
      "UNSUPPORTED_SPORT",
      "Sport provider is unavailable."
    );
  }

  const approvedFootballFixture =
    config.sportSlug === "football" &&
    endpoint === "/fixtures";

  const approvedFootballInsights =
    config.sportSlug === "football" &&
    endpoint === "/fixtures/headtohead";

  const recentFootballFixtures =
    approvedFootballFixture &&
    parameters.team != null &&
    parameters.last === 5 &&
    parameters.status === "FT" &&
    parameters.id == null &&
    parameters.ids == null &&
    parameters.live == null;

  const approvedFootballMatchDetails =
    config.sportSlug === "football" &&
    [
      "/fixtures/events",
      "/fixtures/statistics",
      "/fixtures/lineups",
      "/fixtures/players",
    ].includes(endpoint);

  const approvedMultisportGames =
    [
      "basketball",
      "baseball",
      "rugby",
      "volleyball",
    ].includes(config.sportSlug) &&
    [
      "/games",
      "/games/statistics/teams",
    ].includes(endpoint);

  const approvedInteractiveMatchEndpoint =
    priority === "INTERACTIVE" &&
    (
      approvedFootballMatchDetails ||
      approvedMultisportGames
    );

  if (
    !APPROVED_ENDPOINTS.has(endpoint) &&
    !approvedFootballFixture &&
    !approvedFootballInsights &&
    !approvedInteractiveMatchEndpoint
  ) {
    throw new SportsProviderError(
      "INVALID_ENDPOINT",
      "Endpoint is not approved for this provider request."
    );
  }

  const key = persistentCacheKey(
    config.providerName,
    endpoint,
    parameters
  );

  const cached = await readPersistentCache(
    key,
    config.providerName,
    endpoint,
    validateData
  );

  if (cached) {
    return {
      ...cached,
      quota: null,
      source: "CACHE",
    };
  }

  // Cached responses do not consume request capacity.
  // Check the budget before acquiring a provider lease.
  if (requestBudget?.exhausted) {
    requestBudget.consume();
  }

  const quotaKey = resolveQuotaKey(
    config.sportSlug
  );

  let decision =
    await acquirePersistentQuota(quotaKey, priority);

  if (
    decision.allowed === false &&
    [
      "UNKNOWN_QUOTA",
      "STALE_QUOTA",
      "DAILY_RESERVE",
      "MINUTE_RESERVE",
    ].includes(decision.reason)
  ) {
    const renewed =
      await renewProviderQuota(
        config.sportSlug,
        requestBudget
      );

    if (renewed) {
      // Renewal may have consumed the final request.
      if (requestBudget?.exhausted) {
        requestBudget.consume();
      }

      decision =
        await acquirePersistentQuota(quotaKey, priority);
    }
  }

  if (decision.allowed === false) {
    throw new DiscoveryQuotaError(
      decision.reason,
      decision.retryAt
    );
  }

  let response;

  try {
    requestBudget?.consume();

    response = await requestSportsProvider(
      config.sportSlug,
      endpoint,
      parameters,
      validateData
    );

  } catch (error) {
    if (error instanceof SportsProviderError) {
      await finishPersistentQuota(
        decision.token,
        error.quota,
        error.code,
        quotaKey
      );
    } else {
      await finishPersistentQuota(
        decision.token,
        undefined,
        "NETWORK_ERROR",
        quotaKey
      );
    }

    throw error;
  }

  const finalized = await finishPersistentQuota(
    decision.token,
    response.quota,
    undefined,
    quotaKey
  );

  if (!finalized) {
    throw new Error(
      "Provider execution lease expired."
    );
  }

  // Player responses containing season statistics
  // must use a shorter cache lifetime.
  const upcomingFootballFixtures =
    approvedFootballFixture &&
    parameters.league != null &&
    parameters.season != null &&
    typeof parameters.from === "string" &&
    typeof parameters.to === "string" &&
    parameters.id == null &&
    parameters.ids == null &&
    parameters.live == null;

  const ttl =
    approvedFootballInsights ||
    recentFootballFixtures
      ? PREDICTION_AUTOMATION_POLICY.statisticalInsightsCacheMs
      : upcomingFootballFixtures
      ? PREDICTION_AUTOMATION_POLICY.upcomingFixtureCacheMs
      : approvedFootballFixture ||
          approvedFootballMatchDetails ||
          approvedMultisportGames
        ? PREDICTION_AUTOMATION_POLICY.liveResultCacheMs
        : endpoint === "/players" &&
            parameters.season != null
          ? 24 * 60 * 60 * 1000
          : getDiscoveryCacheTtl(endpoint);

  await writePersistentCache(
    key,
    response,
    ttl
  );

  return {
    ...response,
    source: "FETCH",
  };
}
