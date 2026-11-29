type MatchOwnership = {
  matchDataSource?: string | null;
  providerName?: string | null;
  providerFixtureId?: string | null;
  apiFootballFixtureId?: number | null;
};

export function isProviderManagedMatch(
  match: MatchOwnership
): boolean {
  return (
    match.matchDataSource === "API_FOOTBALL" ||
    match.matchDataSource === "API_FOOTBALL_IMPORT_PENDING" ||
    match.providerName != null ||
    match.providerFixtureId != null ||
    match.apiFootballFixtureId != null
  );
}

export function getAdminMatchCapabilities(
  match: MatchOwnership & {
    status: string;
    scheduledAt: string;
    predictionsClosedAt?: string | null;
    predictionClosesAt?: string | null;
  },
  now = Date.now()
) {
  const providerManaged =
    isProviderManagedMatch(match);

  const pendingVerification =
    match.matchDataSource ===
      "API_FOOTBALL_IMPORT_PENDING";

  const deadline = Math.min(
    Date.parse(match.scheduledAt),
    Date.parse(
      match.predictionClosesAt ?? match.scheduledAt
    )
  );

  const predictionsEditable =
    match.status === "SCHEDULED" &&
    match.predictionsClosedAt == null &&
    Number.isFinite(deadline) &&
    deadline > now;

  const terminal =
    match.status === "FINISHED" ||
    match.status === "CANCELLED";

  return {
    providerManaged,
    pendingVerification,
    canEditDetails:
      !providerManaged && predictionsEditable,
    canEditDeadline:
      predictionsEditable,
    canUpdateResult:
      !providerManaged && !terminal,
  };
}
