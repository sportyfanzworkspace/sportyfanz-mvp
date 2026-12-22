const test = require("node:test");
const assert = require("node:assert/strict");

const {
  validateResultIdentity,
} = require(
  "../../.prediction-test-build/result-identity.js"
);

const provider = "API_SPORTS_FOOTBALL";

const fixture = {
  sportSlug: "football",
  providerName: provider,
  providerFixtureId: "12345",
  homeTeam: {
    providerTeamId: "100",
    name: "Home Team",
    logoUrl: null,
  },
  awayTeam: {
    providerTeamId: "200",
    name: "Away Team",
    logoUrl: null,
  },
};

const stored = {
  sportSlug: "football",
  providerName: provider,
  providerFixtureId: "12345",
  apiFootballFixtureId: 12345,
  homeProviderName: provider,
  awayProviderName: provider,
  homeProviderTeamId: "100",
  awayProviderTeamId: "200",
};

test("accepts fully verified identity", () => {
  assert.deepEqual(
    validateResultIdentity(stored, fixture),
    { valid: true }
  );
});

test("accepts verified legacy fixture identity", () => {
  assert.deepEqual(
    validateResultIdentity({
      ...stored,
      providerName: null,
      providerFixtureId: null,
    }, fixture),
    { valid: true }
  );
});

const invalidCases = [
  [
    "wrong sport",
    { sportSlug: "basketball" },
    "SPORT_MISMATCH",
  ],
  [
    "wrong provider",
    { providerName: "OTHER_PROVIDER" },
    "PROVIDER_MISMATCH",
  ],
  [
    "wrong fixture ID",
    { providerFixtureId: "99999" },
    "FIXTURE_ID_MISMATCH",
  ],
  [
    "wrong legacy fixture ID",
    { apiFootballFixtureId: 99999 },
    "LEGACY_FIXTURE_ID_MISMATCH",
  ],
  [
    "missing fixture identity",
    {
      providerName: null,
      providerFixtureId: null,
      apiFootballFixtureId: null,
    },
    "UNVERIFIED_FIXTURE_IDENTITY",
  ],
  [
    "wrong home provider",
    { homeProviderName: "OTHER_PROVIDER" },
    "TEAM_PROVIDER_MISMATCH",
  ],
  [
    "wrong away provider",
    { awayProviderName: "OTHER_PROVIDER" },
    "TEAM_PROVIDER_MISMATCH",
  ],
  [
    "missing home team identity",
    { homeProviderTeamId: null },
    "UNVERIFIED_TEAM_IDENTITY",
  ],
  [
    "missing away team identity",
    { awayProviderTeamId: null },
    "UNVERIFIED_TEAM_IDENTITY",
  ],
  [
    "wrong home team",
    { homeProviderTeamId: "999" },
    "HOME_TEAM_MISMATCH",
  ],
  [
    "wrong away team",
    { awayProviderTeamId: "999" },
    "AWAY_TEAM_MISMATCH",
  ],
  [
    "reversed home and away teams",
    {
      homeProviderTeamId: "200",
      awayProviderTeamId: "100",
    },
    "HOME_TEAM_MISMATCH",
  ],
];

for (const [name, changes, reason] of invalidCases) {
  test(`rejects ${name}`, () => {
    assert.deepEqual(
      validateResultIdentity({
        ...stored,
        ...changes,
      }, fixture),
      { valid: false, reason }
    );
  });
}
