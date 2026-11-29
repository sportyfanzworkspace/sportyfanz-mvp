import type {
  ProviderResult,
  ProviderQuota,
} from "./client";

import type {
  QuotaBlockReason,
} from "./quota";

// Shared provider result and error definitions.
// All provider execution uses the persistent quota service.

export class DiscoveryQuotaError extends Error {
  constructor(
    public readonly reason: QuotaBlockReason,
    public readonly retryAt: number | null
  ) {
    super(`Discovery request blocked: ${reason}`);
    this.name = "DiscoveryQuotaError";
  }
}

export type DiscoveryProviderResult<T> =
  Omit<ProviderResult<T>, "quota"> & {
    quota: ProviderQuota | null;
    source: "CACHE" | "FETCH" | "SHARED_REQUEST";
  };

const CACHEABLE_ENDPOINTS = new Set([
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
