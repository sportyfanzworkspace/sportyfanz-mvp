/**
 * Hybrid Predictions automation configuration.
 *
 * Automatic imports remain disabled until explicitly enabled.
 * Manual prediction management is unaffected.
 */

export const PREDICTION_AUTOMATION_POLICY = {
  fixtureWindowDays: 7,

  maxFixturesPerImport: 50,

  maxProviderRequestsPerRun: 5,

  upcomingFixtureCacheMs: 30 * 60 * 1000,

  liveResultCacheMs: 60 * 1000,

  finishedResultCacheMs: 5 * 60 * 1000,

  statisticalInsightsCacheMs: 6 * 60 * 60 * 1000,

  participationReward: 5,
} as const;

/**
 * Only sports with verified fixture adapters
 * may be enabled for automatic imports.
 *
 * Football is the initial adapter.
 * Other sports will be enabled after validation.
 */

export const PREDICTION_FIXTURE_CAPABILITIES = {
  football: {
    endpoint: "/fixtures",
    adapterReady: false,
  },

  basketball: {
    endpoint: "/games",
    adapterReady: false,
  },

  baseball: {
    endpoint: "/games",
    adapterReady: false,
  },

  rugby: {
    endpoint: "/games",
    adapterReady: false,
  },

  hockey: {
    endpoint: "/games",
    adapterReady: false,
  },

  handball: {
    endpoint: "/games",
    adapterReady: false,
  },

  "american-football": {
    endpoint: "/games",
    adapterReady: false,
  },

  volleyball: {
    endpoint: "/games",
    adapterReady: false,
  },
} as const;

export function isPredictionAutomationEnabled(): boolean {
  return process.env.PREDICTION_AUTOMATION_ENABLED === "true";
}
