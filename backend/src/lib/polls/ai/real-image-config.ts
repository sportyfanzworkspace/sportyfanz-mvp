import "server-only";

import {
  isPollAutomationEnabled,
} from "./config";

export function getPollRealImageConfig() {
  return {
    enabled:
      isPollAutomationEnabled() &&
      process.env.AI_POLLS_REAL_IMAGES_ENABLED === "true",

    publicationEnabled:
      process.env.AI_POLLS_REAL_IMAGE_PUBLICATION_ENABLED === "true",

    retrievalTimeoutMs: 10_000,

    maxCandidates: 3,

    maxDownloadBytes: 10 * 1024 * 1024,

    maxMetadataBytes: 2 * 1024 * 1024,
  };
}

export function isPollRealImageEnabled(): boolean {
  const config = getPollRealImageConfig();

  return (
    config.enabled &&
    config.publicationEnabled
  );
}
