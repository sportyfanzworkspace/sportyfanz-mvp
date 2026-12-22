const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const filename = path.resolve(
  __dirname,
  "../../src/lib/news-summarizer.ts"
);

const source = fs.readFileSync(filename, "utf8");

const compiled = ts.transpileModule(source, {
  compilerOptions: {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    esModuleInterop: true,
  },
}).outputText;

const loadedModule = { exports: {} };

const execute = vm.runInThisContext(
  `(function(require,module,exports){${compiled}\n})`,
  { filename }
);

execute((specifier) => {
  if (specifier === "cheerio") {
    return require("cheerio");
  }

  throw new Error(`Unexpected dependency: ${specifier}`);
}, loadedModule, loadedModule.exports);

const { buildLocalArticleSummary } = loadedModule.exports;

const article = [
  "Arsenal football club confirmed a major squad development after completing an important training session ahead of the weekend league fixture. The manager said the team had worked carefully on tactical preparation and player fitness throughout the week.",
  "The Arsenal manager explained that the players were focused on improving their performance after recent results raised questions about consistency. Training included defensive organisation, attacking movement and preparation for the opponent.",
  "Arsenal football club confirmed a major squad development after completing an important training session ahead of the weekend league fixture. The manager said the team had worked carefully on tactical preparation and player fitness throughout the week.",
  "The club also confirmed that several young players had joined first-team training as the coaching staff assessed available options. Their involvement could provide additional depth as the competition schedule becomes increasingly demanding.",
  "The manager discussed the importance of maintaining concentration during difficult matches and said the squad remained committed to its objectives. He added that preparation would continue before the final team selection.",
  "Supporters are waiting for further updates about the squad before the next match. The club is expected to provide additional information through its official communications ahead of the fixture.",
].join("\n\n");

test("Local NLP produces a detailed summary from sufficient article content", () => {
  const result = buildLocalArticleSummary(
    "Arsenal squad development ahead of weekend fixture",
    article
  );

  assert.ok(result.length > 0, "Expected a non-empty article summary");
  assert.ok(
    result.split(/\s+/).filter(Boolean).length >= 80,
    "Expected at least 80 summary words"
  );
});

test("Local NLP removes an exactly repeated sentence", () => {
  const result = buildLocalArticleSummary(
    "Arsenal squad development",
    article
  );

  const repeated =
    "Arsenal football club confirmed a major squad development after completing an important training session ahead of the weekend league fixture.";

  assert.equal(
    result.split(repeated).length - 1,
    1,
    "Repeated sentence should appear only once"
  );
});

test("Local NLP preserves the original order of selected sentences", () => {
  const result = buildLocalArticleSummary(
    "Arsenal squad development ahead of weekend fixture",
    article
  );

  const first = result.indexOf("The Arsenal manager explained");
  const second = result.indexOf("The club also confirmed");
  const third = result.indexOf("The manager discussed");

  assert.ok(first >= 0, "Expected manager update in summary");
  assert.ok(second > first, "Expected club update after manager update");
  assert.ok(third > second, "Expected final manager update in original order");
});

test("Local NLP rejects insufficient article content", () => {
  const result = buildLocalArticleSummary(
    "Arsenal squad update",
    "Arsenal confirmed a squad update today. The manager discussed the team. Supporters await further information."
  );

  assert.equal(result, "");
});

test("Local NLP rejects articles with too few usable sentences", () => {
  const result = buildLocalArticleSummary(
    "Football update",
    "The club confirmed an important development for supporters."
  );

  assert.equal(result, "");
});
