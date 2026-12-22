import {
  requestPersistentProvider,
} from "./provider-service";

import {
  DiscoveryQuotaError,
  type DiscoveryProviderResult,
} from "../providers/service";

import {
  getApiSportsProvider,
} from "../providers/config";

import {
  SportsProviderError,
  type ProviderParameters,
} from "../providers/client";

import {
  persistentCacheKey,
} from "./cache";

const MAX_WAIT_MS = 8000;
const MAX_IN_FLIGHT = 50;

const inFlight = new Map<
  string,
  Promise<DiscoveryProviderResult<unknown[]>>
>();

function isArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function delay(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function executeInteractiveRequest(
  sport: string,
  endpoint: string,
  parameters: ProviderParameters
): Promise<DiscoveryProviderResult<unknown[]>> {
  const deadline = Date.now() + MAX_WAIT_MS;

  while (true) {
    try {
      return await requestPersistentProvider(
        sport,
        endpoint,
        parameters,
        isArray,
        undefined,
        "INTERACTIVE"
      );
    } catch (error) {
      if (
        !(error instanceof DiscoveryQuotaError) ||
        error.reason !== "REQUEST_IN_PROGRESS"
      ) {
        throw error;
      }

      const remaining = deadline - Date.now();

      if (remaining <= 0) {
        throw error;
      }

      await delay(
        Math.min(
          remaining,
          350 + Math.floor(Math.random() * 250)
        )
      );
    }
  }
}

export async function requestInteractiveProvider(
  sport: string,
  endpoint: string,
  parameters: ProviderParameters
): Promise<DiscoveryProviderResult<unknown[]>> {
  const config = getApiSportsProvider(sport);

  if (!config) {
    throw new SportsProviderError(
      "UNSUPPORTED_SPORT",
      "Sport provider is unavailable."
    );
  }

  const key = persistentCacheKey(
    config.providerName,
    endpoint,
    parameters
  );

  const existing = inFlight.get(key);

  if (existing) {
    const result = await existing;

    return {
      ...result,
      quota: null,
      source: "SHARED_REQUEST",
    };
  }

  if (inFlight.size >= MAX_IN_FLIGHT) {
    throw new DiscoveryQuotaError(
      "REQUEST_IN_PROGRESS",
      Date.now() + 1000
    );
  }

  const request = executeInteractiveRequest(
    config.sportSlug,
    endpoint,
    parameters
  );

  inFlight.set(key, request);

  try {
    return await request;
  } finally {
    if (inFlight.get(key) === request) {
      inFlight.delete(key);
    }
  }
}
