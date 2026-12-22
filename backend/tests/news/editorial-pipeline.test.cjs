const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const root = path.resolve(__dirname, "../../src/lib/news");
const cache = new Map();

function load(name) {
  if (cache.has(name)) return cache.get(name).exports;

  const filename = path.join(root, `${name}.ts`);
  const source = fs.readFileSync(filename, "utf8");

  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
    },
  }).outputText;

  const module = { exports: {} };
  cache.set(name, module);

  const execute = vm.runInThisContext(
    `(function(require,module,exports){${compiled}\n})`,
    { filename }
  );

  execute((specifier) => {
    if (!specifier.startsWith("./")) {
      throw new Error(`Unexpected dependency: ${specifier}`);
    }

    return load(specifier.slice(2));
  }, module, module.exports);

  return module.exports;
}

const { classifyNews } = load("news-classifier");
const { NEWS_EDITORIAL_CONFIG } = load("editorial-config");
const { calculateNewsScore, rankNews } = load("news-ranking");
const {
  canonicalEditorialUrl,
  headlineSimilarity,
  deduplicateNews,
} = load("news-deduplication");
const { distributeNews } = load("news-distribution");

const NOW = Date.parse("2026-12-16T09:00:00Z");
const RECENT = "2026-12-16T08:00:00Z";

function classify(title, description = "", category = "Sports") {
  return classifyNews({ title, description, category });
}

function story(overrides = {}) {
  return {
    id: "story-1",
    title: "Arsenal announce important squad update",
    link: "https://example.com/story-1",
    sport: "Football",
    topic: "General News",
    geography: "International",
    regions: ["International"],
    publishedAt: RECENT,
    editorialScore: 50,
    sourceQuality: 80,
    ...overrides,
  };
}

test("Breaking News takes priority over injury classification", () => {
  const result = classify(
    "Breaking: Arsenal striker ruled out with injury",
    "The player has suffered a hamstring injury."
  );

  assert.equal(result.sport, "Football");
  assert.equal(result.topic, "Breaking News");
});

test("Football transfer rumours are recognised", () => {
  const result = classify(
    "PSG face competition from Arsenal for Nusa",
    "Paris Saint-Germain are interested in signing the player."
  );

  assert.equal(result.sport, "Football");
  assert.equal(result.topic, "Transfer Rumours");
});

test("Rugby and suspension stories are recognised", () => {
  const result = classify(
    "Springboks player suspended after disciplinary action"
  );

  assert.equal(result.sport, "Rugby");
  assert.equal(result.topic, "Suspensions");
});

test("Darts and its competition news are recognised", () => {
  const result = classify(
    "World Darts Championship schedule announced"
  );

  assert.equal(result.sport, "Darts");
  assert.equal(result.topic, "Competition News");
});

test("American Football is distinguished from association football", () => {
  const result = classify(
    "Jacksonville Jaguars score two touchdowns"
  );

  assert.equal(result.sport, "American Football");
});

test("Nigeria takes geographic priority over wider Africa", () => {
  const result = classify(
    "Super Eagles announce squad for African competition",
    "Nigeria prepare for the tournament against Ghana."
  );

  assert.equal(result.geography, "Nigeria");
  assert.ok(result.regions.includes("Africa"));
});

test("Darts remains within the existing Other sport allocation", () => {
  assert.equal(
    Object.prototype.hasOwnProperty.call(
      NEWS_EDITORIAL_CONFIG.sportTargets,
      "Darts"
    ),
    false
  );

  assert.equal(NEWS_EDITORIAL_CONFIG.sportTargets.Other, 5);

  const selected = distributeNews([
    story({ id: "darts-1", sport: "Darts" }),
  ], 1);

  assert.equal(selected.length, 1);
  assert.equal(selected[0].sport, "Darts");
});

test("Editorial ranking rejects future stories and keeps undated stories eligible", () => {
  const future = story({
    id: "future",
    publishedAt: "2026-12-17T09:00:00Z",
  });

  const undated = story({
    id: "undated",
    publishedAt: null,
  });

  assert.equal(calculateNewsScore(future, NOW), -1);
  assert.equal(calculateNewsScore(undated, NOW), 0);
});

test("Ranking places stronger eligible stories first", () => {
  const ranked = rankNews([
    story({ id: "older", publishedAt: "2026-12-15T08:00:00Z" }),
    story({ id: "newer", publishedAt: RECENT }),
  ], NOW);

  assert.equal(ranked[0].id, "newer");
  assert.ok(ranked[0].editorialScore >= ranked[1].editorialScore);
});

test("Distribution respects its requested maximum and excludes negative scores", () => {
  const stories = Array.from({ length: 8 }, (_, index) =>
    story({
      id: `story-${index}`,
      editorialScore: index === 7 ? -1 : 50 + index,
    })
  );

  const selected = distributeNews(stories, 3);

  assert.equal(selected.length, 3);
  assert.ok(selected.every(item => item.editorialScore >= 0));
});

test("Dated stories are selected ahead of undated stories", () => {
  const selected = distributeNews([
    story({
      id: "undated-high",
      publishedAt: null,
      editorialScore: 1000,
    }),
    story({
      id: "dated-low",
      publishedAt: RECENT,
      editorialScore: 1,
    }),
  ], 1);

  assert.equal(selected.length, 1);
  assert.equal(selected[0].id, "dated-low");
});

test("Canonical URLs remove tracking parameters", () => {
  const result = canonicalEditorialUrl(
    "https://example.com/story?utm_source=test&id=5#section"
  );

  assert.equal(result, "https://example.com/story?id=5");
});

test("Deduplication retains the first version of an identical URL", () => {
  const first = story({
    id: "first",
    link: "https://example.com/story?utm_source=bbc",
  });

  const second = story({
    id: "second",
    link: "https://example.com/story",
  });

  const result = deduplicateNews([first, second]);

  assert.equal(result.length, 1);
  assert.equal(result[0].id, "first");
});

test("Deduplication preserves stories from different sports", () => {
  const first = story({
    id: "football",
    sport: "Football",
    link: "https://example.com/football-story",
  });

  const second = story({
    id: "rugby",
    sport: "Rugby",
    link: "https://example.com/rugby-story",
  });

  const result = deduplicateNews([first, second]);

  assert.equal(result.length, 2);
});

test("Headline similarity recognises closely matching headlines", () => {
  const similarity = headlineSimilarity(
    "Arsenal announce major signing ahead of January transfer window",
    "Arsenal announce major signing before January transfer window"
  );

  assert.ok(similarity >= 0.85);
});

test("Cricket is recognised from the article URL when absent from the headline", () => {
  const result = classifyNews({
    title: "Cummins ruled out of second New Zealand Test with shoulder injury",
    description: "",
    category: "Sports",
    articleUrl: "https://www.skysports.com/cricket/news/12040/example",
  });

  assert.equal(result.sport, "Cricket");
  assert.equal(result.topic, "Injuries");
});

test("Transfer interest phrasing is recognised in gossip headlines", () => {
  const result = classify(
    "Liverpool eye Newcastle's Willock",
    "Newcastle midfielder Joe Willock is on Liverpool's radar."
  );

  assert.equal(result.sport, "Football");
  assert.equal(result.topic, "Transfer Rumours");
});

test("Cummins reports from different publishers are deduplicated using summaries", () => {
  const first = story({
    id: "cummins-sky",
    title: "Cummins ruled out of second New Zealand Test with shoulder injury",
    sport: "Cricket",
    topic: "Injuries",
    link: "https://example.com/cummins-sky",
    publishedAt: "2026-12-16T06:30:00Z",
    summary: "Pat Cummins has been ruled out of Australia's second Test against New Zealand after suffering a shoulder injury.",
  });

  const second = story({
    id: "cummins-bbc",
    title: "Cummins to miss second NZ Test through injury",
    sport: "Cricket",
    topic: "Injuries",
    link: "https://example.com/cummins-bbc",
    publishedAt: "2026-12-15T23:54:33Z",
    summary: "Australia captain Pat Cummins will miss the second Test against New Zealand because of a shoulder injury.",
  });

  const result = deduplicateNews([first, second]);

  assert.equal(result.length, 1);
  assert.equal(result[0].id, "cummins-sky");
});

test("Khelif reports about the same return bout are deduplicated using summaries", () => {
  const first = story({
    id: "khelif-bbc",
    title: "'I suffered a lot' - Khelif wins on boxing return",
    sport: "Boxing",
    topic: "General News",
    link: "https://example.com/khelif-bbc",
    publishedAt: "2026-12-16T07:29:09Z",
    summary: "Imane Khelif wins her first professional boxing bout since the Olympic Games after returning to competition.",
  });

  const second = story({
    id: "khelif-sky",
    title: "Khelif returns to boxing to win first bout since Olympic Games",
    sport: "Boxing",
    topic: "General News",
    link: "https://example.com/khelif-sky",
    publishedAt: "2026-12-16T07:26:00Z",
    summary: "Imane Khelif returned to boxing and won her first bout since the Olympic Games in Paris.",
  });

  const result = deduplicateNews([first, second]);

  assert.equal(result.length, 1);
  assert.equal(result[0].id, "khelif-bbc");
});

test("Women's World Cup draw is classified as Competition News", () => {
  const result = classify(
    "England drawn with Morocco for 2027 Women's World Cup"
  );

  assert.equal(result.sport, "Football");
  assert.equal(result.topic, "Competition News");
});

test("AFCON hosting bids are classified as Competition News", () => {
  const result = classify(
    "Libya bids to host Afcon in 2031 or 2033"
  );

  assert.equal(result.sport, "Football");
  assert.equal(result.topic, "Competition News");
});

test("Women's World Cup play-off news is classified as Competition News", () => {
  const result = classify(
    "Six sides discover Women's World Cup play-off fate"
  );

  assert.equal(result.sport, "Football");
  assert.equal(result.topic, "Competition News");
});

test("A coach banned in a rugby story is classified as Suspensions", () => {
  const result = classify(
    "Springboks assistant coach banned like Erasmus"
  );

  assert.equal(result.sport, "Rugby");
  assert.equal(result.topic, "Suspensions");
});

test("Blind football development stories are recognised", () => {
  const result = classify(
    "From two players and a custom ball, South Sudan's blind footballers target LA 2028"
  );

  assert.equal(result.topic, "Sports Development");
});

test("Different stories about the same sport are not merged solely because they share an athlete", () => {
  const first = story({
    id: "athlete-injury",
    title: "Khelif discusses recovery after training setback",
    sport: "Boxing",
    topic: "Injuries",
    link: "https://example.com/khelif-injury",
    summary: "Imane Khelif discusses her recovery and training programme before returning to competition.",
  });

  const second = story({
    id: "athlete-return",
    title: "Khelif wins on boxing return",
    sport: "Boxing",
    topic: "General News",
    link: "https://example.com/khelif-return",
    summary: "Imane Khelif wins her first professional boxing bout since the Olympic Games.",
  });

  assert.equal(deduplicateNews([first, second]).length, 2);
});

