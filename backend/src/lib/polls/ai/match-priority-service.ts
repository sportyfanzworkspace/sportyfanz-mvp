import "server-only";

import type {
  PollAutomationCategory,
  PollAutomationSport,
  PollAutomationSettingsSnapshot,
} from "./types";

export function calculatePollEventPriority(
  category: Exclude<
    PollAutomationCategory,
    "SCHEDULED"
  >,
  sport: PollAutomationSport,
  settings: Pick<
    PollAutomationSettingsSnapshot,
    "footballPriority" | "liveMatchPriority"
  >
): number {
  const base = {
    BREAKING_NEWS: 140,
    PRE_MATCH: 150,
    LIVE_MATCH: 150,
    POST_MATCH: 130,
  }[category];

  const footballBonus =
    settings.footballPriority &&
    sport === "Football"
      ? 30
      : 0;

  const liveBonus =
    settings.liveMatchPriority &&
    category === "LIVE_MATCH"
      ? 50
      : 0;

  return base + footballBonus + liveBonus;
}
