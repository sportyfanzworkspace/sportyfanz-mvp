import {
  requestSportsProvider,
  SportsProviderError,
} from "../providers/client";

import {
  acquireQuotaObservation,
  finishPersistentQuota,
} from "./quota";

import {
  resolveQuotaKey,
} from "./quota-identity";

type SubscriptionStatus = {
  subscription: {
    active: boolean;
  };
  account?: unknown;
};

function validStatus(
  value: unknown
): value is SubscriptionStatus {
  if (
    typeof value !== "object" ||
    value === null ||
    Array.isArray(value)
  ) {
    return false;
  }

  const status =
    value as Partial<SubscriptionStatus>;

  return (
    typeof status.subscription?.active ===
      "boolean"
  );
}

export async function renewProviderQuota(
  sport: string,
  requestBudget?: {
    readonly exhausted: boolean;
    consume(): void;
  }
): Promise<boolean> {
  const quotaKey = resolveQuotaKey(sport);

  if (requestBudget?.exhausted) {
    requestBudget.consume();
  }

  const token =
    await acquireQuotaObservation(quotaKey);

  if (!token) return false;

  try {
    requestBudget?.consume();

    const response = await requestSportsProvider(
      sport,
      "/status",
      {},
      validStatus
    );

    if (!response.data.subscription.active) {
      await finishPersistentQuota(
        token,
        response.quota,
        "ACCESS_RESTRICTED",
        quotaKey
      );

      return false;
    }

    return await finishPersistentQuota(
      token,
      response.quota,
      undefined,
      quotaKey
    );

  } catch (error) {
    await finishPersistentQuota(
      token,
      error instanceof SportsProviderError &&
          error.quota
          ? {
              dailyLimit: null,
              dailyRemaining: null,
              minuteLimit: null,
              minuteRemaining: null,
              retryAfter: error.quota.retryAfter,
            }
          : undefined,
      error instanceof SportsProviderError
        ? error.code
        : "NETWORK_ERROR",
      quotaKey
    );

    return false;
  }
}


export async function checkProviderConnection(
  sport: string
) {
  const quotaKey = resolveQuotaKey(sport);

  const token =
    await acquireQuotaObservation(quotaKey);

  if (!token) {
    return {
      status: "OBSERVATION_UNAVAILABLE" as const,
      accountStatusAvailable: false,
      requestsRemaining: null,
    };
  }

  try {
    const response = await requestSportsProvider(
      sport,
      "/status",
      {},
      validStatus
    );

    const active =
      response.data.subscription.active;

    const finalized = await finishPersistentQuota(
      token,
      response.quota,
      active ? undefined : "ACCESS_RESTRICTED",
      quotaKey
    );

    if (!finalized) {
      return {
        status: "OBSERVATION_UNAVAILABLE" as const,
        accountStatusAvailable: false,
        requestsRemaining: null,
      };
    }

    return {
      status: active
        ? "CONNECTED" as const
        : "INACTIVE_SUBSCRIPTION" as const,
      accountStatusAvailable:
        Boolean(response.data.account),
      requestsRemaining:
        response.quota.dailyRemaining != null
          ? String(response.quota.dailyRemaining)
          : null,
    };

  } catch (error) {
    await finishPersistentQuota(
      token,
      error instanceof SportsProviderError
        ? error.quota ?? undefined
        : undefined,
      error instanceof SportsProviderError
        ? error.code
        : "NETWORK_ERROR",
      quotaKey
    );

    throw error;
  }
}
