const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

// Load only the pure subject validation service.
// No database, AI provider or network access.
const filename = path.resolve(
  __dirname,
  "../../src/lib/polls/ai/image-subject-service.ts"
);

const source = fs.readFileSync(filename, "utf8");

const compiled = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
  },
}).outputText;

const isolatedModule = { exports: {} };

vm.runInNewContext(
  compiled,
  {
    module: isolatedModule,
    exports: isolatedModule.exports,
    require(name) {
      if (name === "server-only") return {};
      throw new Error(
        "Unexpected dependency: " + name
      );
    },
  },
  { filename }
);

const {
  validatePollImageSelection,
  normalizePollImageSubject,
  containsPollImageSubject,
} = isolatedModule.exports;

function poll(question, options, sport = "Football") {
  return {
    source: "AI",
    category: "SCHEDULED",
    sport,
    question,
    options,
    sources: [],
  };
}

function subject(name, type = "PLAYER") {
  return { name, type };
}

function select(mode, subjects, content) {
  return validatePollImageSelection(
    { mode, subjects },
    content
  );
}

function expectMode(
  mode,
  subjects,
  content,
  expectedMode,
  expectedCount
) {
  const result = select(
    mode,
    subjects,
    content
  );

  assert.equal(result.mode, expectedMode);
  assert.equal(
    result.subjects.length,
    expectedCount
  );

  return result;
}

test("01: Messi versus Ronaldo in question", () => {
  expectMode(
    "COMPARISON",
    [subject("Messi"), subject("Ronaldo")],
    poll(
      "Who is better, Messi or Ronaldo?",
      ["Messi", "Ronaldo"]
    ),
    "COMPARISON",
    2
  );
});

test("02: Competitors appear only in options", () => {
  expectMode(
    "COMPARISON",
    [subject("Messi"), subject("Ronaldo")],
    poll(
      "Who is the greatest footballer?",
      ["Messi", "Ronaldo"]
    ),
    "COMPARISON",
    2
  );
});

test("03: Single manager photograph", () => {
  expectMode(
    "SINGLE",
    [subject("Mourinho", "MANAGER")],
    poll(
      "How effective is Mourinho's tactical approach?",
      ["Very effective", "Average", "Poor"]
    ),
    "SINGLE",
    1
  );
});

test("04: Two managers compared", () => {
  expectMode(
    "COMPARISON",
    [
      subject("Mourinho", "MANAGER"),
      subject("Guardiola", "COACH"),
    ],
    poll(
      "Which manager has the better tactics?",
      ["Mourinho", "Guardiola"]
    ),
    "COMPARISON",
    2
  );
});

test("05: Three competing clubs", () => {
  const names = [
    "Arsenal",
    "Chelsea",
    "Liverpool",
  ];

  expectMode(
    "COMPARISON",
    names.map(name => subject(name, "TEAM")),
    poll(
      "Which club has the strongest squad?",
      names
    ),
    "COMPARISON",
    3
  );
});

test("06: Four basketball personalities", () => {
  const names = [
    "LeBron James",
    "Stephen Curry",
    "Kevin Durant",
    "Nikola Jokic",
  ];

  const result = expectMode(
    "COMPARISON",
    names.map(name => subject(name)),
    poll(
      "Who is your favourite basketball player?",
      names,
      "Basketball"
    ),
    "COMPARISON",
    4
  );

  assert.ok(
    result.subjects.every(
      item => item.sport === "Basketball"
    )
  );
});

test("07: Match comparison with draw option", () => {
  expectMode(
    "COMPARISON",
    [
      subject("Arsenal", "TEAM"),
      subject("Chelsea", "TEAM"),
    ],
    poll(
      "Who will win the match?",
      ["Arsenal", "Chelsea", "Draw"]
    ),
    "COMPARISON",
    2
  );
});

test("08: Five competitors use neutral image", () => {
  const names = [
    "Messi",
    "Ronaldo",
    "Neymar",
    "Mbappe",
    "Haaland",
  ];

  expectMode(
    "COMPARISON",
    names.map(name => subject(name)),
    poll("Who is your favourite?", names),
    "GENERAL_SPORT",
    0
  );
});

test("09: Missing competitor rejected", () => {
  expectMode(
    "COMPARISON",
    [subject("Messi"), subject("Ronaldo")],
    poll(
      "Who is your favourite player?",
      ["Messi", "Ronaldo", "Neymar"]
    ),
    "GENERAL_SPORT",
    0
  );
});

test("10: Single competitor cannot dominate", () => {
  expectMode(
    "SINGLE",
    [subject("Messi")],
    poll(
      "Who is better, Messi or Ronaldo?",
      ["Messi", "Ronaldo"]
    ),
    "GENERAL_SPORT",
    0
  );
});

test("11: Duplicate subjects rejected", () => {
  expectMode(
    "COMPARISON",
    [subject("Messi"), subject("MESSI")],
    poll(
      "Who is better?",
      ["Messi", "Ronaldo"]
    ),
    "GENERAL_SPORT",
    0
  );
});

test("12: Overlapping aliases rejected", () => {
  expectMode(
    "COMPARISON",
    [
      subject("Lionel Messi"),
      subject("Messi"),
    ],
    poll(
      "What do you think of Lionel Messi?",
      ["Excellent", "Average"]
    ),
    "GENERAL_SPORT",
    0
  );
});

test("13: Invented subject rejected", () => {
  expectMode(
    "COMPARISON",
    [subject("Messi"), subject("Neymar")],
    poll(
      "Who is better?",
      ["Messi", "Ronaldo"]
    ),
    "GENERAL_SPORT",
    0
  );
});

test("14: Mixed competitor categories rejected", () => {
  expectMode(
    "COMPARISON",
    [
      subject("Messi"),
      subject("Arsenal", "TEAM"),
    ],
    poll(
      "Which do you prefer?",
      ["Messi", "Arsenal"]
    ),
    "GENERAL_SPORT",
    0
  );
});

test("15: Invalid subject type rejected", () => {
  expectMode(
    "SINGLE",
    [subject("Football", "SPORT")],
    poll(
      "Is Football entertaining?",
      ["Yes", "No"]
    ),
    "GENERAL_SPORT",
    0
  );
});

test("16: General sport fallback", () => {
  expectMode(
    "GENERAL_SPORT",
    [],
    poll(
      "Which sport is most entertaining?",
      ["Football", "Basketball", "Tennis"]
    ),
    "GENERAL_SPORT",
    0
  );
});

test("17: Accent normalization", () => {
  assert.equal(
    normalizePollImageSubject("Kylian Mbappé"),
    "kylian mbappe"
  );
});

test("18: Whole-name matching", () => {
  assert.equal(
    containsPollImageSubject(
      "Messi's performances",
      "Messi"
    ),
    true
  );

  assert.equal(
    containsPollImageSubject(
      "Manchester United",
      "Man"
    ),
    false
  );
});

test("19: Malformed response uses neutral fallback", () => {
  for (const value of [
    null,
    undefined,
    [],
    {},
    "invalid",
    { mode: "COMPARISON", subjects: null },
  ]) {
    const result = validatePollImageSelection(
      value,
      poll("Who is better?", ["Messi", "Ronaldo"])
    );

    assert.equal(result.mode, "GENERAL_SPORT");
    assert.equal(result.subjects.length, 0);
  }
});

test("20: Comparison with opinion-based options", () => {
  expectMode(
    "COMPARISON",
    [
      subject("Mourinho", "MANAGER"),
      subject("Guardiola", "MANAGER"),
    ],
    poll(
      "Are Mourinho and Guardiola equally influential?",
      ["Yes", "No", "Not sure"]
    ),
    "COMPARISON",
    2
  );
});

test("21: Invalid comparison size rejected", () => {
  expectMode(
    "COMPARISON",
    [subject("Messi")],
    poll(
      "What do you think of Messi?",
      ["Excellent", "Average"]
    ),
    "GENERAL_SPORT",
    0
  );
});

test("22: Description-only subject rejected", () => {
  const content = poll(
    "Is modern football entertaining?",
    ["Yes", "No"]
  );

  content.description =
    "Messi has entertained millions of fans.";

  expectMode(
    "SINGLE",
    [subject("Messi")],
    content,
    "GENERAL_SPORT",
    0
  );
});
