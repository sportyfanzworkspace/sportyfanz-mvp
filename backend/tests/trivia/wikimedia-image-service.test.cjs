const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const sharp = require("sharp");

const filename = path.resolve(
  __dirname,
  "../../src/lib/trivia/ai/wikimedia-image-service.ts"
);

const compiled = ts.transpileModule(
  fs.readFileSync(filename, "utf8"),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
      esModuleInterop: true,
    },
  }
).outputText;

const identityFilename = path.resolve(
  __dirname,
  "../../src/lib/trivia/ai/photo-identity-service.ts"
);

const identityCompiled = ts.transpileModule(
  fs.readFileSync(identityFilename, "utf8"),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.CommonJS,
    },
  }
).outputText;

const identityModule = { exports: {} };

vm.runInNewContext(
  identityCompiled,
  {
    module: identityModule,
    exports: identityModule.exports,
    URL,
  },
  { filename: identityFilename }
);

const subject = {
  type: "MANAGER",
  name: "Jose Mourinho",
  sport: "Football",
};

const imageUrl =
  "https://upload.wikimedia.org/wikipedia/commons/a/ab/Mourinho.jpg";

const sourceUrl =
  "https://commons.wikimedia.org/wiki/File:Mourinho.jpg";

function validPage() {
  return {
    title: "File:Jose Mourinho portrait.jpg",
    imageinfo: [{
      url: imageUrl,
      descriptionurl: sourceUrl,
      mime: "image/jpeg",
      width: 800,
      height: 600,
      extmetadata: {
        Artist: { value: "Test Photographer" },
        LicenseShortName: { value: "CC BY 4.0" },
        LicenseUrl: {
          value:
            "https://creativecommons.org/licenses/by/4.0/",
        },
        ImageDescription: {
          value: "Jose Mourinho at a sporting event",
        },
        Credit: { value: "Own work" },
      },
    }],
  };
}

function metadataResponse(pages) {
  return new Response(
    JSON.stringify({ query: { pages } }),
    {
      status: 200,
      headers: {
        "content-type": "application/json",
      },
    }
  );
}

function loadService(mockFetch, overrides = {}) {
  const calls = [];

  const config = {
    enabled: true,
    publicationEnabled: true,
    retrievalTimeoutMs: 10000,
    maxCandidates: 3,
    maxDownloadBytes: 10 * 1024 * 1024,
    maxMetadataBytes: 2 * 1024 * 1024,
    ...overrides,
  };

  config.mode = "HYBRID";
  config.realImagesEnabled = config.enabled;

  const isolatedModule = { exports: {} };

  vm.runInNewContext(
    compiled,
    {
      module: isolatedModule,
      exports: isolatedModule.exports,
      Buffer,
      URL,
      URLSearchParams,
      AbortSignal,

      process: {
        env: {
          AI_TRIVIA_REAL_IMAGE_PUBLICATION_ENABLED:
            config.publicationEnabled
              ? "true"
              : "false",
        },
      },

      fetch: async (url, options) => {
        calls.push({ url, options });

        return mockFetch(url, options);
      },
      require(name) {
        if (name === "server-only") return {};
        if (name === "sharp") return sharp;

        if (name === "./photo-identity-service") {
          return identityModule.exports;
        }

        if (name === "./hybrid-image-config") {
          return {
            getHybridImageConfig: () => config,
          };
        }

        throw new Error(
          "Unexpected dependency: " + name
        );
      },
    },
    { filename }
  );

  return {
    ...isolatedModule.exports,
    calls,
  };
}

async function search(
  pages,
  overrides = {},
  selectedSubject = subject
) {
  const service = loadService(
    async () => metadataResponse(pages),
    overrides
  );

  return service.searchLicensedSportsImages(
    selectedSubject
  );
}

function candidate() {
  return {
    sourceType: "REAL_IMAGE",
    provider: "WIKIMEDIA_COMMONS",
    subjectName: subject.name,
    subjectType: subject.type,
    imageUrl,
    sourceUrl,
    title: "Jose Mourinho portrait",
    author: "Test Photographer",
    license: "CC BY 4.0",
    licenseUrl:
      "https://creativecommons.org/licenses/by/4.0/",
    attribution: "Test photograph attribution",
    mimeType: "image/jpeg",
  };
}

async function testJpeg(
  width = 800,
  height = 600
) {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: "#305070",
    },
  }).jpeg().toBuffer();
}

function imageResponse(
  bytes,
  mime = "image/jpeg",
  headers = {}
) {
  return new Response(bytes, {
    status: 200,
    headers: {
      "content-type": mime,
      ...headers,
    },
  });
}

test("01: Valid licensed manager photograph", async () => {
  const results = await search([validPage()]);

  assert.equal(results.length, 1);
  assert.equal(results[0].subjectType, "MANAGER");
  assert.equal(results[0].license, "CC BY 4.0");
  assert.equal(results[0].author, "Test Photographer");
  assert.equal(results[0].sourceUrl, sourceUrl);
});

test("02: Coach subject supported", async () => {
  const results = await search(
    [validPage()],
    {},
    { ...subject, type: "COACH" }
  );

  assert.equal(results.length, 1);
});

test("03: CC BY 3.0 accepted", async () => {
  const page = validPage();
  const meta = page.imageinfo[0].extmetadata;

  meta.LicenseShortName.value = "CC BY 3.0";
  meta.LicenseUrl.value =
    "https://creativecommons.org/licenses/by/3.0/";

  assert.equal((await search([page])).length, 1);
});

test("04: CC0 accepted", async () => {
  const page = validPage();
  const meta = page.imageinfo[0].extmetadata;

  meta.LicenseShortName.value = "CC0";
  meta.LicenseUrl.value =
    "https://creativecommons.org/publicdomain/zero/1.0/";

  assert.equal((await search([page])).length, 1);
});

test("05: Unsupported licence rejected", async () => {
  const page = validPage();

  page.imageinfo[0].extmetadata
    .LicenseShortName.value = "All rights reserved";

  assert.equal((await search([page])).length, 0);
});

test("06: Mismatched licence URL rejected", async () => {
  const page = validPage();

  page.imageinfo[0].extmetadata
    .LicenseUrl.value = "https://example.com/licence";

  assert.equal((await search([page])).length, 0);
});

test("07: Missing author rejected", async () => {
  const page = validPage();

  delete page.imageinfo[0].extmetadata.Artist;

  assert.equal((await search([page])).length, 0);
});

test("08: Subject missing from title rejected", async () => {
  const page = validPage();

  page.title = "File:Unrelated photograph.jpg";

  assert.equal((await search([page])).length, 0);
});

test("09: Subject missing from description rejected", async () => {
  const page = validPage();

  page.imageinfo[0].extmetadata
    .ImageDescription.value = "Unrelated person";

  assert.equal((await search([page])).length, 0);
});

test("10: Custom attribution rejected", async () => {
  const page = validPage();

  page.imageinfo[0].extmetadata.Attribution = {
    value: "Special mandatory credit",
  };

  assert.equal((await search([page])).length, 0);
});

test("11: Additional restrictions rejected", async () => {
  const page = validPage();

  page.imageinfo[0].extmetadata.Restrictions = {
    value: "Additional restrictions apply",
  };

  assert.equal((await search([page])).length, 0);
});

test("12: Unsupported credit requirements rejected", async () => {
  const page = validPage();

  page.imageinfo[0].extmetadata.Credit.value =
    "External commercial agency";

  assert.equal((await search([page])).length, 0);
});

test("13: Untrusted image host rejected", async () => {
  const page = validPage();

  page.imageinfo[0].url =
    "https://upload.wikimedia.org.example.com/photo.jpg";

  assert.equal((await search([page])).length, 0);
});

test("14: HTTP image URL rejected", async () => {
  const page = validPage();

  page.imageinfo[0].url =
    imageUrl.replace("https:", "http:");

  assert.equal((await search([page])).length, 0);
});

test("15: URL credentials rejected", async () => {
  const page = validPage();

  page.imageinfo[0].url =
    "https://user:password@upload.wikimedia.org/photo.jpg";

  assert.equal((await search([page])).length, 0);
});

test("16: Invalid Commons source page rejected", async () => {
  const page = validPage();

  page.imageinfo[0].descriptionurl =
    "https://commons.wikimedia.org/wiki/Main_Page";

  assert.equal((await search([page])).length, 0);
});

test("17: Unsupported image MIME rejected", async () => {
  const page = validPage();

  page.imageinfo[0].mime = "image/svg+xml";

  assert.equal((await search([page])).length, 0);
});

test("18: Undersized photograph rejected", async () => {
  const page = validPage();

  page.imageinfo[0].width = 100;

  assert.equal((await search([page])).length, 0);
});

test("19: Duplicate image URLs removed", async () => {
  const results = await search([
    validPage(),
    validPage(),
    validPage(),
  ]);

  assert.equal(results.length, 1);
});

test("20: Maximum three candidates enforced", async () => {
  const pages = Array.from(
    { length: 6 },
    (_, index) => {
      const page = validPage();

      page.title =
        `File:Jose Mourinho portrait ${index}.jpg`;

      page.imageinfo[0].url =
        imageUrl.replace(
          "Mourinho.jpg",
          `Mourinho-${index}.jpg`
        );

      page.imageinfo[0].descriptionurl =
        sourceUrl.replace(
          "Mourinho.jpg",
          `Mourinho-${index}.jpg`
        );

      return page;
    }
  );

  assert.equal((await search(pages)).length, 3);
});

test("21: Disabled retrieval makes no request", async () => {
  const service = loadService(
    async () => {
      throw new Error("Unexpected network request");
    },
    { enabled: false }
  );

  const results =
    await service.searchLicensedSportsImages(subject);

  assert.equal(results.length, 0);
  assert.equal(service.calls.length, 0);
});

test("22: Publication disabled makes no request", async () => {
  const service = loadService(
    async () => {
      throw new Error("Unexpected network request");
    },
    { publicationEnabled: false }
  );

  const results =
    await service.searchLicensedSportsImages(subject);

  assert.equal(results.length, 0);
  assert.equal(service.calls.length, 0);
});

test("23: Metadata response limit enforced", async () => {
  const oversizedBody = JSON.stringify({
    query: { pages: [] },
    padding: "x".repeat(2 * 1024 * 1024),
  });

  const service = loadService(
    async () => new Response(
      oversizedBody,
      {
        status: 200,
        headers: {
          "content-type": "application/json",
        },
      }
    )
  );

  await assert.rejects(
    service.searchLicensedSportsImages(subject),
    /WIKIMEDIA_RESPONSE_TOO_LARGE/
  );

  assert.equal(service.calls.length, 1);
});

test("23A: Excessive declared metadata length rejected", async () => {
  const service = loadService(
    async () => new Response(
      JSON.stringify({
        query: { pages: [] },
      }),
      {
        status: 200,
        headers: {
          "content-type": "application/json",
          "content-length":
            String(2 * 1024 * 1024 + 1),
        },
      }
    )
  );

  await assert.rejects(
    service.searchLicensedSportsImages(subject),
    /WIKIMEDIA_RESPONSE_TOO_LARGE/
  );

  assert.equal(service.calls.length, 1);
});

test("23B: Metadata at exact 2 MB limit accepted", async () => {
  const prefix =
    '{"query":{"pages":[]},"padding":"';

  const suffix = '"}';

  const body =
    prefix +
    "x".repeat(
      2 * 1024 * 1024 -
      Buffer.byteLength(prefix) -
      Buffer.byteLength(suffix)
    ) +
    suffix;

  assert.equal(
    Buffer.byteLength(body),
    2 * 1024 * 1024
  );

  const service = loadService(
    async () => new Response(body, {
      status: 200,
      headers: {
        "content-type": "application/json",
      },
    })
  );

  const result =
    await service.searchLicensedSportsImages(
      subject
    );

  assert.equal(result.length, 0);
  assert.equal(service.calls.length, 1);
});

test("24: Search redirects disabled", async () => {
  const service = loadService(
    async () => metadataResponse([validPage()])
  );

  await service.searchLicensedSportsImages(subject);

  assert.equal(
    service.calls[0].options.redirect,
    "error"
  );

  assert.equal(
    new URL(service.calls[0].url).hostname,
    "commons.wikimedia.org"
  );
});

test("25: Valid JPEG download accepted", async () => {
  const bytes = await testJpeg();

  const service = loadService(
    async () => imageResponse(bytes)
  );

  const result =
    await service.downloadLicensedSportsImage(
      candidate()
    );

  assert.equal(result.mimeType, "image/jpeg");
  assert.equal(result.bytes.length, bytes.length);
  assert.equal(result.model, "wikimedia-commons");
});

test("26: Unsafe download URL rejected before fetch", async () => {
  const service = loadService(
    async () => {
      throw new Error("Unexpected network request");
    }
  );

  await assert.rejects(
    service.downloadLicensedSportsImage({
      ...candidate(),
      imageUrl: "https://example.com/photo.jpg",
    }),
    /INVALID_WIKIMEDIA_IMAGE_URL/
  );

  assert.equal(service.calls.length, 0);
});

test("27: Download MIME mismatch rejected", async () => {
  const bytes = await testJpeg();

  const service = loadService(
    async () => imageResponse(bytes, "image/png")
  );

  await assert.rejects(
    service.downloadLicensedSportsImage(candidate()),
    /INVALID_WIKIMEDIA_IMAGE_TYPE/
  );
});

test("28: Corrupt image rejected", async () => {
  const service = loadService(
    async () => imageResponse(
      Buffer.from("not a valid JPEG")
    )
  );

  await assert.rejects(
    service.downloadLicensedSportsImage(candidate())
  );
});

test("29: Download byte limit enforced", async () => {
  const bytes = await testJpeg();

  const service = loadService(
    async () => imageResponse(bytes),
    { maxDownloadBytes: 32 }
  );

  await assert.rejects(
    service.downloadLicensedSportsImage(candidate()),
    /WIKIMEDIA_RESPONSE_TOO_LARGE/
  );
});

test("30: Excessive declared length rejected", async () => {
  const bytes = await testJpeg();

  const service = loadService(
    async () => imageResponse(
      bytes,
      "image/jpeg",
      { "content-length": "99999999" }
    )
  );

  await assert.rejects(
    service.downloadLicensedSportsImage(candidate()),
    /WIKIMEDIA_RESPONSE_TOO_LARGE/
  );
});

test("31: Undersized decoded image rejected", async () => {
  const bytes = await testJpeg(100, 100);

  const service = loadService(
    async () => imageResponse(bytes)
  );

  await assert.rejects(
    service.downloadLicensedSportsImage(candidate()),
    /INVALID_WIKIMEDIA_IMAGE_METADATA/
  );
});

test("32: Download redirects disabled", async () => {
  const bytes = await testJpeg();

  const service = loadService(
    async () => imageResponse(bytes)
  );

  await service.downloadLicensedSportsImage(
    candidate()
  );

  assert.equal(
    service.calls[0].options.redirect,
    "error"
  );
});

test("33: Disabled download makes no request", async () => {
  const service = loadService(
    async () => {
      throw new Error("Unexpected network request");
    },
    { enabled: false }
  );

  await assert.rejects(
    service.downloadLicensedSportsImage(candidate()),
    /REAL_TRIVIA_IMAGES_DISABLED/
  );

  assert.equal(service.calls.length, 0);
});

test("34: Malformed page records safely ignored", async () => {
  const results = await search([
    null,
    {},
    { title: "Invalid", imageinfo: null },
    validPage(),
  ]);

  assert.equal(results.length, 1);
});

test("35: Provider API error rejected", async () => {
  const service = loadService(
    async () => new Response(
      JSON.stringify({
        error: { code: "test_error" },
      }),
      { status: 200 }
    )
  );

  await assert.rejects(
    service.searchLicensedSportsImages(subject),
    /WIKIMEDIA_API_ERROR/
  );
});


test("Canonical duplicate Commons source removed", async () => {
  const first = validPage();
  const second = validPage();

  second.imageinfo[0].descriptionurl =
    sourceUrl + "#details";

  second.imageinfo[0].url =
    imageUrl.replace("Mourinho.jpg", "Different.jpg");

  const results = await search([first, second]);

  assert.equal(results.length, 1);
});

test("Canonical duplicate download URL removed", async () => {
  const first = validPage();
  const second = validPage();

  second.imageinfo[0].descriptionurl =
    sourceUrl.replace("Mourinho.jpg", "Different.jpg");

  second.imageinfo[0].url =
    imageUrl + "?size=800";

  const results = await search([first, second]);

  assert.equal(results.length, 1);
});

test("Original and thumbnail provider candidates deduplicated", async () => {
  const first = validPage();
  const second = validPage();

  second.imageinfo[0].descriptionurl =
    sourceUrl.replace("Mourinho.jpg", "Different.jpg");

  second.imageinfo[0].thumburl =
    "https://upload.wikimedia.org/wikipedia/commons/" +
    "thumb/a/ab/Mourinho.jpg/800px-Mourinho.jpg";

  const results = await search([first, second]);

  assert.equal(results.length, 1);
});
