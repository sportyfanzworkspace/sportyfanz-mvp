const assert = require("node:assert/strict");
const { test } = require("node:test");

const {
  calculateTeamForm,
  calculateHeadToHead,
} = require(
  "../../.prediction-test-build/statistical-insights.js"
);

const cutoff = Date.parse("2026-11-29T12:00:00Z");

function fixture(
  id,
  daysAgo,
  home,
  away,
  homeScore,
  awayScore,
  status = "FINISHED"
) {
  return {
    sportSlug: "football",
    providerName: "API_SPORTS_FOOTBALL",
    providerFixtureId: String(id),
    scheduledAt: new Date(
      cutoff - daysAgo * 86400000
    ).toISOString(),
    status,
    homeTeam: {
      providerTeamId: String(home),
    },
    awayTeam: {
      providerTeamId: String(away),
    },
    homeScore,
    awayScore,
  };
}

const matches = [
  fixture(1, 1, 10, 20, 2, 0),
  fixture(2, 2, 20, 10, 1, 3),
  fixture(3, 3, 10, 20, 1, 1),
  fixture(4, 4, 20, 10, 2, 0),
  fixture(5, 5, 10, 20, 4, 1),
  fixture(6, 6, 10, 20, 0, 5),
];

test("Recent form uses the latest five results", () => {
  assert.deepEqual(
    calculateTeamForm(matches, "10", cutoff),
    {
      played: 5,
      wins: 3,
      draws: 1,
      losses: 1,
      goalsScored: 10,
      goalsConceded: 5,
      form: ["W", "W", "D", "L", "W"],
    }
  );
});

test("Away-team results use correct orientation", () => {
  assert.deepEqual(
    calculateTeamForm(matches, "20", cutoff).form,
    ["L", "L", "D", "W", "L"]
  );
});

test("Head-to-head handles reversed team positions", () => {
  assert.deepEqual(
    calculateHeadToHead(matches, "10", "20", cutoff),
    {
      played: 5,
      homeWins: 3,
      draws: 1,
      awayWins: 1,
    }
  );
});

test("Unfinished fixtures are excluded", () => {
  assert.equal(
    calculateTeamForm(
      [fixture(7, 1, 10, 20, 0, 0, "LIVE")],
      "10",
      cutoff
    ),
    null
  );
});

test("Future fixtures are excluded", () => {
  assert.equal(
    calculateTeamForm(
      [fixture(8, -1, 10, 20, 2, 0)],
      "10",
      cutoff
    ),
    null
  );
});

test("Duplicate fixtures are counted once", () => {
  assert.equal(
    calculateTeamForm(
      [matches[0], matches[0]],
      "10",
      cutoff
    ).played,
    1
  );
});

test("Conflicting duplicate results are excluded", () => {
  assert.equal(
    calculateTeamForm(
      [
        matches[0],
        { ...matches[0], homeScore: 5 },
      ],
      "10",
      cutoff
    ),
    null
  );
});

test("Invalid scores are excluded", () => {
  for (const score of [null, -1, 1.5, NaN]) {
    assert.equal(
      calculateTeamForm(
        [{ ...matches[0], homeScore: score }],
        "10",
        cutoff
      ),
      null
    );
  }
});

test("Unrelated teams produce no statistics", () => {
  assert.equal(
    calculateTeamForm(matches, "999", cutoff),
    null
  );
});

test("Empty history returns unavailable statistics", () => {
  assert.equal(
    calculateTeamForm([], "10", cutoff),
    null
  );

  assert.equal(
    calculateHeadToHead([], "10", "20", cutoff),
    null
  );
});

test("Head-to-head excludes unrelated opponents", () => {
  assert.equal(
    calculateHeadToHead(
      [fixture(9, 1, 10, 30, 3, 0)],
      "10",
      "20",
      cutoff
    ),
    null
  );
});

test("Partial history reports actual sample size", () => {
  const result = calculateTeamForm(
    matches.slice(0, 2),
    "10",
    cutoff
  );

  assert.equal(result.played, 2);
  assert.equal(result.wins, 2);
});
