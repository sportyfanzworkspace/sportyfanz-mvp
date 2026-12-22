const test = require("node:test");
const assert = require("node:assert/strict");

const {
  normalizeFootballFixture,
  isFootballFixtureArray,
} = require("../../.prediction-test-build/adapters/football.js");

function fixture() {
  return {
    fixture: {
      id: 123456,
      date: "2026-12-01T20:00:00+00:00",
      status: { short: "NS" },
      venue: { name: "Example Stadium" },
    },
    league: {
      id: 39,
      name: "Example League",
    },
    teams: {
      home: {
        id: 100,
        name: "Home FC",
        logo: "https://example.com/home.png",
      },
      away: {
        id: 200,
        name: "Away FC",
        logo: "https://example.com/away.png",
      },
    },
    goals: {
      home: null,
      away: null,
    },
  };
}

test("normalizes a scheduled fixture", () => {
  const result = normalizeFootballFixture(fixture());

  assert.equal(result.valid, true);
  assert.equal(result.fixture.sportSlug, "football");
  assert.equal(result.fixture.providerName, "API_SPORTS_FOOTBALL");
  assert.equal(result.fixture.providerFixtureId, "123456");
  assert.equal(result.fixture.providerCompetitionId, "39");
  assert.equal(result.fixture.status, "SCHEDULED");
  assert.equal(result.fixture.homeTeam.providerTeamId, "100");
  assert.equal(result.fixture.awayTeam.providerTeamId, "200");
  assert.equal(result.fixture.homeScore, null);
  assert.equal(result.fixture.awayScore, null);
});

test("normalizes kickoff to UTC", () => {
  const input = fixture();
  input.fixture.date = "2026-12-01T21:00:00+01:00";

  const result = normalizeFootballFixture(input);

  assert.equal(result.valid, true);
  assert.equal(
    result.fixture.scheduledAt,
    "2026-12-01T20:00:00.000Z"
  );
});

test("rejects an invalid fixture ID", () => {
  const input = fixture();
  input.fixture.id = -1;

  assert.equal(normalizeFootballFixture(input).valid, false);
});

test("rejects an invalid team ID", () => {
  const input = fixture();
  input.teams.home.id = 0;

  assert.equal(normalizeFootballFixture(input).valid, false);
});

test("rejects identical home and away teams", () => {
  const input = fixture();
  input.teams.away.id = input.teams.home.id;

  assert.equal(normalizeFootballFixture(input).valid, false);
});

test("rejects invalid kickoff dates", () => {
  const input = fixture();
  input.fixture.date = "invalid-date";

  assert.equal(normalizeFootballFixture(input).valid, false);
});

test("rejects kickoff without timezone", () => {
  const input = fixture();
  input.fixture.date = "2026-12-01T20:00:00";

  assert.equal(normalizeFootballFixture(input).valid, false);
});

test("rejects unconfirmed TBD fixtures", () => {
  const input = fixture();
  input.fixture.status.short = "TBD";

  assert.equal(normalizeFootballFixture(input).valid, false);
});

test("rejects unknown provider statuses", () => {
  const input = fixture();
  input.fixture.status.short = "UNKNOWN";

  assert.equal(normalizeFootballFixture(input).valid, false);
});

test("normalizes live fixtures", () => {
  const input = fixture();
  input.fixture.status.short = "1H";
  input.goals = { home: 1, away: 0 };

  const result = normalizeFootballFixture(input);

  assert.equal(result.valid, true);
  assert.equal(result.fixture.status, "LIVE");
  assert.equal(result.fixture.homeScore, 1);
});

test("normalizes halftime fixtures", () => {
  const input = fixture();
  input.fixture.status.short = "HT";

  const result = normalizeFootballFixture(input);

  assert.equal(result.valid, true);
  assert.equal(result.fixture.status, "HALF_TIME");
});

test("normalizes finished fixtures", () => {
  const input = fixture();
  input.fixture.status.short = "FT";
  input.goals = { home: 2, away: 1 };

  const result = normalizeFootballFixture(input);

  assert.equal(result.valid, true);
  assert.equal(result.fixture.status, "FINISHED");
  assert.equal(result.fixture.homeScore, 2);
  assert.equal(result.fixture.awayScore, 1);
});

test("accepts a genuine zero-zero final score", () => {
  const input = fixture();
  input.fixture.status.short = "FT";
  input.goals = { home: 0, away: 0 };

  assert.equal(normalizeFootballFixture(input).valid, true);
});

test("rejects finished fixtures without scores", () => {
  const input = fixture();
  input.fixture.status.short = "FT";

  assert.equal(normalizeFootballFixture(input).valid, false);
});

test("rejects invalid final scores", () => {
  for (const score of [-1, 21, 1.5, "2", null]) {
    const input = fixture();
    input.fixture.status.short = "FT";
    input.goals = { home: score, away: 0 };

    assert.equal(normalizeFootballFixture(input).valid, false);
  }
});

test("normalizes postponed fixtures", () => {
  const input = fixture();
  input.fixture.status.short = "PST";

  const result = normalizeFootballFixture(input);

  assert.equal(result.valid, true);
  assert.equal(result.fixture.status, "POSTPONED");
});

test("normalizes cancelled fixtures", () => {
  const input = fixture();
  input.fixture.status.short = "CANC";

  const result = normalizeFootballFixture(input);

  assert.equal(result.valid, true);
  assert.equal(result.fixture.status, "CANCELLED");
});

test("discards insecure logo URLs", () => {
  const input = fixture();
  input.teams.home.logo = "http://example.com/logo.png";

  const result = normalizeFootballFixture(input);

  assert.equal(result.valid, true);
  assert.equal(result.fixture.homeTeam.logoUrl, null);
});

test("rejects malformed fixture objects", () => {
  for (const input of [null, [], {}, "fixture", 123]) {
    assert.equal(normalizeFootballFixture(input).valid, false);
  }
});

test("validates provider response array", () => {
  assert.equal(isFootballFixtureArray([]), true);
  assert.equal(isFootballFixtureArray([fixture()]), true);
  assert.equal(isFootballFixtureArray({}), false);
  assert.equal(isFootballFixtureArray(null), false);
});
