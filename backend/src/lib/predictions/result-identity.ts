import type {
  NormalizedPredictionFixture,
} from "./fixture-types";

export type StoredResultIdentity = {
  sportSlug: string;
  providerName: string | null;
  providerFixtureId: string | null;
  apiFootballFixtureId: number | null;
  homeProviderName: string | null;
  awayProviderName: string | null;
  homeProviderTeamId: string | null;
  awayProviderTeamId: string | null;
};

export type ResultIdentityValidation =
  | { valid: true }
  | { valid: false; reason: string };

export function validateResultIdentity(
  stored: StoredResultIdentity,
  fixture: NormalizedPredictionFixture
): ResultIdentityValidation {
  if (stored.sportSlug !== fixture.sportSlug) {
    return {
      valid: false,
      reason: "SPORT_MISMATCH",
    };
  }

  if (
    stored.providerName !== null &&
    stored.providerName !== fixture.providerName
  ) {
    return {
      valid: false,
      reason: "PROVIDER_MISMATCH",
    };
  }

  if (
    stored.providerFixtureId !== null &&
    stored.providerFixtureId !==
      fixture.providerFixtureId
  ) {
    return {
      valid: false,
      reason: "FIXTURE_ID_MISMATCH",
    };
  }

  if (
    stored.sportSlug === "football" &&
    stored.apiFootballFixtureId !== null &&
    String(stored.apiFootballFixtureId) !==
      fixture.providerFixtureId
  ) {
    return {
      valid: false,
      reason: "LEGACY_FIXTURE_ID_MISMATCH",
    };
  }

  const genericIdentityConfirmed =
    stored.providerName === fixture.providerName &&
    stored.providerFixtureId ===
      fixture.providerFixtureId;

  const legacyIdentityConfirmed =
    stored.sportSlug === "football" &&
    fixture.providerName === "API_SPORTS_FOOTBALL" &&
    stored.apiFootballFixtureId !== null &&
    String(stored.apiFootballFixtureId) ===
      fixture.providerFixtureId;

  if (
    !genericIdentityConfirmed &&
    !legacyIdentityConfirmed
  ) {
    return {
      valid: false,
      reason: "UNVERIFIED_FIXTURE_IDENTITY",
    };
  }

  if (
    stored.homeProviderName !== fixture.providerName ||
    stored.awayProviderName !== fixture.providerName
  ) {
    return {
      valid: false,
      reason: "TEAM_PROVIDER_MISMATCH",
    };
  }

  if (
    !stored.homeProviderTeamId ||
    !stored.awayProviderTeamId
  ) {
    return {
      valid: false,
      reason: "UNVERIFIED_TEAM_IDENTITY",
    };
  }

  if (
    stored.homeProviderTeamId !==
      fixture.homeTeam.providerTeamId
  ) {
    return {
      valid: false,
      reason: "HOME_TEAM_MISMATCH",
    };
  }

  if (
    stored.awayProviderTeamId !==
      fixture.awayTeam.providerTeamId
  ) {
    return {
      valid: false,
      reason: "AWAY_TEAM_MISMATCH",
    };
  }

  if (
    stored.homeProviderTeamId ===
    stored.awayProviderTeamId
  ) {
    return {
      valid: false,
      reason: "IDENTICAL_TEAMS",
    };
  }

  return { valid: true };
}
