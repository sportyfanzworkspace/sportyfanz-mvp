const test = require("node:test");
const assert = require("node:assert/strict");

const {
  checkFixtureEligibility,
  findDuplicateFixture,
} = require("../../.prediction-test-build/fixture-eligibility.js");

const {
  resolvePredictionTeams,
} = require("../../.prediction-test-build/team-resolution.js");

const NOW = Date.parse("2026-12-01T00:00:00Z");

function fixture() {
  return {
    sportSlug: "football",
    providerName: "API_SPORTS_FOOTBALL",
    providerFixtureId: "123456",
    providerCompetitionId: "39",
    competitionName: "Example League",
    scheduledAt: "2026-12-02T18:00:00Z",
    venue: null,
    status: "SCHEDULED",
    providerStatus: "NS",
    homeTeam: {
      providerTeamId: "100",
      name: "Home FC",
      logoUrl: null,
    },
    awayTeam: {
      providerTeamId: "200",
      name: "Away FC",
      logoUrl: null,
    },
    homeScore: null,
    awayScore: null,
  };
}

function teams() {
  return [
    {
      id: 10,
      sportId: 1,
      name: "Home FC",
      providerName: "API_SPORTS_FOOTBALL",
      providerTeamId: "100",
      isActive: true,
    },
    {
      id: 20,
      sportId: 1,
      name: "Away FC",
      providerName: "API_SPORTS_FOOTBALL",
      providerTeamId: "200",
      isActive: true,
    },
  ];
}

function existingMatch() {
  return {
    id: 500,
    sportId: 1,
    homeTeamId: 10,
    awayTeamId: 20,
    scheduledAt: "2026-12-02T18:00:00Z",
    providerName: null,
    providerFixtureId: null,
    apiFootballFixtureId: null,
  };
}

test("accepts eligible upcoming fixture", () => {
  assert.equal(
    checkFixtureEligibility(fixture(), NOW).eligible,
    true
  );
});

test("rejects kickoff at or before current time", () => {
  for (const date of [
    "2026-11-30T18:00:00Z",
    "2026-12-01T00:00:00Z",
  ]) {
    const input = fixture();
    input.scheduledAt = date;

    assert.equal(
      checkFixtureEligibility(input, NOW).eligible,
      false
    );
  }
});

test("rejects fixtures outside seven-day window", () => {
  const input = fixture();
  input.scheduledAt = "2026-12-09T18:00:00Z";

  assert.equal(
    checkFixtureEligibility(input, NOW).eligible,
    false
  );
});

test("accepts exact seven-day boundary", () => {
  const input = fixture();
  input.scheduledAt = "2026-12-08T00:00:00Z";

  assert.equal(
    checkFixtureEligibility(input, NOW).eligible,
    true
  );
});

test("rejects non-scheduled fixtures", () => {
  for (const status of [
    "LIVE",
    "HALF_TIME",
    "FINISHED",
    "POSTPONED",
    "CANCELLED",
  ]) {
    const input = fixture();
    input.status = status;

    assert.equal(
      checkFixtureEligibility(input, NOW).eligible,
      false
    );
  }
});

test("rejects missing provider identity", () => {
  const input = fixture();
  input.providerFixtureId = "";

  assert.equal(
    checkFixtureEligibility(input, NOW).eligible,
    false
  );
});

test("rejects missing competition identity", () => {
  const input = fixture();
  input.providerCompetitionId = null;

  assert.equal(
    checkFixtureEligibility(input, NOW).eligible,
    false
  );
});

test("rejects identical provider teams", () => {
  const input = fixture();
  input.awayTeam.providerTeamId =
    input.homeTeam.providerTeamId;

  assert.equal(
    checkFixtureEligibility(input, NOW).eligible,
    false
  );
});

test("rejects invalid kickoff", () => {
  const input = fixture();
  input.scheduledAt = "invalid";

  assert.equal(
    checkFixtureEligibility(input, NOW).eligible,
    false
  );
});

test("rejects invalid reference time", () => {
  assert.equal(
    checkFixtureEligibility(fixture(), NaN).eligible,
    false
  );
});

test("detects generic provider duplicate", () => {
  const match = existingMatch();
  match.providerName = "API_SPORTS_FOOTBALL";
  match.providerFixtureId = "123456";
  match.scheduledAt = "2026-12-20T18:00:00Z";

  assert.equal(
    findDuplicateFixture(
      fixture(), [match], 1, 10, 20
    ).id,
    500
  );
});

test("detects legacy football fixture duplicate", () => {
  const match = existingMatch();
  match.apiFootballFixtureId = 123456;
  match.scheduledAt = "2026-12-20T18:00:00Z";

  assert.equal(
    findDuplicateFixture(
      fixture(), [match], 1, 10, 20
    ).id,
    500
  );
});

test("detects nearby manual fixture", () => {
  assert.equal(
    findDuplicateFixture(
      fixture(), [existingMatch()], 1, 10, 20
    ).id,
    500
  );
});

test("detects reversed team duplicate", () => {
  const match = existingMatch();
  match.homeTeamId = 20;
  match.awayTeamId = 10;

  assert.equal(
    findDuplicateFixture(
      fixture(), [match], 1, 10, 20
    ).id,
    500
  );
});

test("allows unrelated fixture", () => {
  const match = existingMatch();
  match.awayTeamId = 30;

  assert.equal(
    findDuplicateFixture(
      fixture(), [match], 1, 10, 20
    ),
    null
  );
});

test("allows fixture outside duplicate time window", () => {
  const match = existingMatch();
  match.scheduledAt = "2026-12-03T18:00:00Z";

  assert.equal(
    findDuplicateFixture(
      fixture(), [match], 1, 10, 20
    ),
    null
  );
});

test("does not match unrelated sport", () => {
  const match = existingMatch();
  match.sportId = 2;

  assert.equal(
    findDuplicateFixture(
      fixture(), [match], 1, 10, 20
    ),
    null
  );
});

test("resolves existing provider teams", () => {
  assert.deepEqual(
    resolvePredictionTeams(fixture(), 1, teams()),
    {
      resolved: true,
      homeTeamId: 10,
      awayTeamId: 20,
    }
  );
});

test("rejects inactive team", () => {
  const records = teams();
  records[0].isActive = false;

  assert.equal(
    resolvePredictionTeams(
      fixture(), 1, records
    ).resolved,
    false
  );
});

test("rejects cross-sport team", () => {
  const records = teams();
  records[1].sportId = 2;

  assert.equal(
    resolvePredictionTeams(
      fixture(), 1, records
    ).resolved,
    false
  );
});

test("rejects mismatched provider", () => {
  const records = teams();
  records[0].providerName = "OTHER_PROVIDER";

  assert.equal(
    resolvePredictionTeams(
      fixture(), 1, records
    ).resolved,
    false
  );
});

test("rejects missing team", () => {
  assert.equal(
    resolvePredictionTeams(
      fixture(), 1, []
    ).resolved,
    false
  );
});

test("rejects ambiguous provider team identity", () => {
  const records = teams();
  records.push({ ...records[0], id: 99 });

  assert.equal(
    resolvePredictionTeams(
      fixture(), 1, records
    ).resolved,
    false
  );
});

test("rejects identical resolved database teams", () => {
  const records = teams();
  records[1].id = records[0].id;

  assert.equal(
    resolvePredictionTeams(
      fixture(), 1, records
    ).resolved,
    false
  );
});

test("does not fall back to team name matching", () => {
  const records = teams();
  records[0].providerTeamId = "999";

  assert.equal(
    resolvePredictionTeams(
      fixture(), 1, records
    ).resolved,
    false
  );
});
