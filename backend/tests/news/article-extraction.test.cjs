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
  if (specifier === "cheerio") return require("cheerio");
  throw new Error(`Unexpected dependency: ${specifier}`);
}, loadedModule, loadedModule.exports);

const { extractArticleText } = loadedModule.exports;

const originalFetch = global.fetch;

function makeArticleHtml() {
  const paragraph = [
    "The football club confirmed an important development ahead of its next league fixture.",
    "The manager explained that the players had completed their preparations and were focused on improving their recent performances.",
    "The coaching staff reviewed the team's tactical approach, fitness and availability before making the final selection.",
    "Supporters are expecting further updates as the club prepares for the upcoming match.",
  ].join(" ");

  return `
    <html>
      <body>
        <nav>Navigation content should not appear.</nav>
        <article>
          <h1>Football news update</h1>
          ${Array.from({ length: 8 }, () => `<p>${paragraph}</p>`).join("")}
          <footer>Footer content should not appear.</footer>
        </article>
      </body>
    </html>
  `;
}

function mockResponse({
  status = 200,
  contentType = "text/html; charset=utf-8",
  html = makeArticleHtml(),
} = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get(name) {
        return name.toLowerCase() === "content-type"
          ? contentType
          : null;
      },
    },
    async text() {
      return html;
    },
  };
}

test.afterEach(() => {
  global.fetch = originalFetch;
});

test("extracts article paragraphs from an allowed publisher", async () => {
  global.fetch = async () => mockResponse();

  const result = await extractArticleText(
    "https://www.bbc.com/sport/football/test"
  );

  assert.ok(result.length >= 1200);
  assert.ok(result.split(/\s+/).length >= 180);
  assert.ok(result.includes("The football club confirmed"));
  assert.ok(!result.includes("Navigation content"));
  assert.ok(!result.includes("Footer content"));
});

test("rejects unsupported publisher before making a request", async () => {
  let fetchCalled = false;

  global.fetch = async () => {
    fetchCalled = true;
    return mockResponse();
  };

  await assert.rejects(
    extractArticleText("https://example.com/article"),
    /Unsupported article URL/
  );

  assert.equal(fetchCalled, false);
});

test("rejects insecure HTTP publisher URLs", async () => {
  await assert.rejects(
    extractArticleText("http://www.bbc.com/sport/football/test"),
    /Unsupported article URL/
  );
});

test("rejects publisher URLs containing credentials", async () => {
  await assert.rejects(
    extractArticleText(
      "https://user:password@www.bbc.com/sport/football/test"
    ),
    /Unsupported article URL/
  );
});

test("rejects publisher redirects", async () => {
  let requestOptions;

  global.fetch = async (_url, options) => {
    requestOptions = options;
    throw new TypeError("Redirect rejected");
  };

  await assert.rejects(
    extractArticleText("https://www.bbc.com/sport/football/test"),
    /Redirect rejected/
  );

  assert.equal(requestOptions.redirect, "error");
});

test("rejects publisher HTTP errors", async () => {
  global.fetch = async () => mockResponse({ status: 503 });

  await assert.rejects(
    extractArticleText("https://www.bbc.com/sport/football/test"),
    /Publisher returned HTTP 503/
  );
});

test("rejects non-HTML publisher responses", async () => {
  global.fetch = async () =>
    mockResponse({ contentType: "application/json" });

  await assert.rejects(
    extractArticleText("https://www.bbc.com/sport/football/test"),
    /Publisher did not return HTML/
  );
});

test("rejects insufficient article content", async () => {
  global.fetch = async () =>
    mockResponse({
      html: "<html><body><article><p>Short article content.</p></article></body></html>",
    });

  await assert.rejects(
    extractArticleText("https://www.bbc.com/sport/football/test"),
    /Insufficient article content/
  );
});
