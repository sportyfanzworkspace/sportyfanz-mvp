export type ResultSyncCandidate = {
  id: number;
  status: string;
  scheduledAt: string;
};

export function prioritizeResultFixtures<
  T extends ResultSyncCandidate
>(
  matches: readonly T[],
  now = Date.now()
): T[] {
  if (!Number.isFinite(now)) {
    throw new Error("Invalid result sync time.");
  }

  const oneHour = 60 * 60 * 1000;

  function priority(match: T): number {
    const kickoff = Date.parse(
      match.scheduledAt
    );

    if (!Number.isFinite(kickoff)) {
      return Infinity;
    }

    switch (match.status) {
      case "LIVE":
      case "HALF_TIME":
        return 0;

      case "SCHEDULED":
        if (kickoff <= now) return 1;

        if (kickoff <= now + oneHour) {
          return 2;
        }

        return Infinity;

      case "POSTPONED":
        return 3;

      default:
        return Infinity;
    }
  }

  return matches
    .map(match => ({
      match,
      priority: priority(match),
    }))
    .filter(item =>
      Number.isFinite(item.priority)
    )
    .sort((a, b) =>
      a.priority - b.priority ||
      Date.parse(a.match.scheduledAt) -
        Date.parse(b.match.scheduledAt) ||
      a.match.id - b.match.id
    )
    .map(item => item.match);
}
