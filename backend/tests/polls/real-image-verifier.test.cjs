const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const sharp = require("sharp");

const directory = path.resolve(
  __dirname,
  "../../src/lib/polls/ai"
);

function loadModule(name, dependencies = {}) {
  const filename = path.join(directory, name);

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

  const isolatedModule = { exports: {} };

  vm.runInNewContext(
    compiled,
    {
      module: isolatedModule,
      exports: isolatedModule.exports,
      Buffer,

      require(name) {
        if (name === "server-only") return {};

        if (
          Object.prototype.hasOwnProperty.call(
            dependencies,
            name
          )
        ) {
          return dependencies[name];
        }

        throw new Error(
          "Unexpected dependency: " + name
        );
      },
    },
    { filename }
  );

  return isolatedModule.exports;
}

const subjectService = loadModule(
  "image-subject-service.ts"
);

const config = {
  width: 1200,
  height: 900,
  targetBytes: 1024 * 1024,
  maxBytes: 2 * 1024 * 1024,
};

const checks = [
  "sportRelevant",
  "questionRelevant",
  "subjectsClearlyVisible",
  "compositionComplete",
  "balancedPresentation",
  "noMisleadingEventPresentation",
  "noAddedVotingRecommendation",
  "appropriateContent",
  "visualQualityAcceptable",
];

function passingChecks() {
  return Object.fromEntries(
    checks.map(check => [check, true])
  );
}

function loadVerifier(options = {}) {
  const calls = [];

  const service = loadModule(
    "real-image-verifier.ts",
    {
      "./gemini-client": {
        async generatePollJSON(input) {
          calls.push(input);

          if (options.error) {
            throw options.error;
          }

          return {
            data:
              Object.prototype.hasOwnProperty.call(
                options,
                "data"
              )
                ? options.data
                : passingChecks(),

            model:
              Object.prototype.hasOwnProperty.call(
                options,
                "model"
              )
                ? options.model
                : "gemini-test-model",

            totalTokens: 100,
          };
        },
      },

      "./real-image-config": {
        isPollRealImageEnabled:
          () => options.enabled !== false,
      },

      "./config": {
        POLL_IMAGE_CONFIG: config,
      },

      "./image-subject-service":
        subjectService,
    }
  );

  return {
    ...service,
    calls,
  };
}

function makeSubject(name, type = "PLAYER") {
  return {
    name,
    type,
    sport: "Football",
  };
}

function makeProvenance(subject, index) {
  return {
    sourceType: "REAL_IMAGE",
    provider: "WIKIMEDIA_COMMONS",

    subjectName: subject.name,
    subjectType: subject.type,

    imageUrl:
      "https://upload.wikimedia.org/test/photo-" +
      index + ".jpg",

    sourceUrl:
      "https://commons.wikimedia.org/wiki/File:Photo-" +
      index + ".jpg",

    title: subject.name + " photograph",
    author: "Test photographer " + index,
    license: "CC BY 4.0",

    licenseUrl:
      "https://creativecommons.org/licenses/by/4.0/",

    attribution: "Test photograph attribution",
    mimeType: "image/jpeg",
  };
}

async function makeFixture(single = false) {
  const subjects = single
    ? [makeSubject("Jose Mourinho", "MANAGER")]
    : [
        makeSubject("Lionel Messi"),
        makeSubject("Cristiano Ronaldo"),
      ];

  const content = {
    source: "AI",
    category: "SCHEDULED",
    sport: "Football",

    question: single
      ? "What do you think of Jose Mourinho's tactical approach?"
      : "Who is better, Lionel Messi or Cristiano Ronaldo?",

    options: single
      ? ["Effective", "Too defensive"]
      : ["Lionel Messi", "Cristiano Ronaldo"],

    sources: [],
  };

  const selection = {
    mode: single ? "SINGLE" : "COMPARISON",
    subjects,
  };

  const bytes = await sharp({
    create: {
      width: 1200,
      height: 900,
      channels: 3,
      background: "#305070",
    },
  }).webp().toBuffer();

  const image = {
    processed: {
      bytes,
      mimeType: "image/webp",
      width: 1200,
      height: 900,
      sizeBytes: bytes.length,
    },

    provenance: subjects.map(
      (subject, index) =>
        makeProvenance(subject, index)
    ),

    source: "REAL_IMAGE",
    model: "wikimedia-commons",
    mode: selection.mode,
  };

  return {
    content,
    selection,
    image,
  };
}

async function verify(service, fixture) {
  return service.verifyRealPollImage(
    fixture.content,
    fixture.selection,
    fixture.image
  );
}

async function rejectBeforeRequest(
  mutate,
  expectedError
) {
  const service = loadVerifier();
  const fixture = await makeFixture();

  mutate(fixture);

  await assert.rejects(
    verify(service, fixture),
    expectedError
  );

  assert.equal(service.calls.length, 0);
}

test("01: Valid comparison passes mocked verification", async () => {
  const service = loadVerifier();

  const result = await verify(
    service,
    await makeFixture()
  );

  assert.equal(result.verified, true);

  assert.equal(
    result.verificationModel,
    "gemini-test-model"
  );

  assert.ok(
    Number.isFinite(
      Date.parse(result.verifiedAt)
    )
  );

  assert.equal(service.calls.length, 1);
});

test("02: Valid single manager photograph passes", async () => {
  const service = loadVerifier();

  const result = await verify(
    service,
    await makeFixture(true)
  );

  assert.equal(result.verified, true);
  assert.equal(service.calls.length, 1);
});

test("03: Disabled real images make no AI request", async () => {
  const service = loadVerifier({
    enabled: false,
  });

  await assert.rejects(
    verify(service, await makeFixture()),
    /REAL_POLL_IMAGES_DISABLED/
  );

  assert.equal(service.calls.length, 0);
});

test("04: Incomplete comparison rejected", async () => {
  await rejectBeforeRequest(
    fixture => fixture.image.provenance.pop(),
    /INVALID_REAL_POLL_IMAGE_SELECTION/
  );
});

test("05: Incorrect composition mode rejected", async () => {
  await rejectBeforeRequest(
    fixture => fixture.image.mode = "SINGLE",
    /INVALID_REAL_POLL_IMAGE_SELECTION/
  );
});

test("06: Incorrect source rejected", async () => {
  await rejectBeforeRequest(
    fixture =>
      fixture.image.source = "GENERATIVE_IMAGE",
    /INVALID_REAL_POLL_IMAGE_SELECTION/
  );
});

test("07: Incorrect provider model rejected", async () => {
  await rejectBeforeRequest(
    fixture =>
      fixture.image.model = "unknown-provider",
    /INVALID_REAL_POLL_IMAGE_SELECTION/
  );
});

test("08: Invented competitor rejected", async () => {
  await rejectBeforeRequest(
    fixture => {
      fixture.selection.subjects[1].name =
        "Neymar";
    },
    /INVALID_REAL_POLL_IMAGE_SELECTION/
  );
});

test("09: Incorrect image dimensions rejected", async () => {
  await rejectBeforeRequest(
    fixture =>
      fixture.image.processed.width = 800,
    /INVALID_REAL_POLL_IMAGE_OUTPUT/
  );
});

test("10: Unsupported output MIME rejected", async () => {
  await rejectBeforeRequest(
    fixture =>
      fixture.image.processed.mimeType = "image/png",
    /INVALID_REAL_POLL_IMAGE_OUTPUT/
  );
});

test("11: Incorrect image size metadata rejected", async () => {
  await rejectBeforeRequest(
    fixture =>
      fixture.image.processed.sizeBytes += 1,
    /INVALID_REAL_POLL_IMAGE_OUTPUT/
  );
});

test("12: Oversized image rejected", async () => {
  await rejectBeforeRequest(
    fixture => {
      fixture.image.processed.bytes =
        Buffer.alloc(1024 * 1024 + 1);

      fixture.image.processed.sizeBytes =
        fixture.image.processed.bytes.length;
    },
    /INVALID_REAL_POLL_IMAGE_OUTPUT/
  );
});

test("13: Empty image rejected", async () => {
  await rejectBeforeRequest(
    fixture => {
      fixture.image.processed.bytes =
        Buffer.alloc(0);

      fixture.image.processed.sizeBytes = 0;
    },
    /INVALID_REAL_POLL_IMAGE_OUTPUT/
  );
});

test("14: Incorrect subject provenance rejected", async () => {
  await rejectBeforeRequest(
    fixture => {
      fixture.image.provenance[0].subjectName =
        "Unrelated player";
    },
    /INVALID_REAL_POLL_IMAGE_PROVENANCE/
  );
});

test("15: Incorrect provenance provider rejected", async () => {
  await rejectBeforeRequest(
    fixture => {
      fixture.image.provenance[0].provider =
        "UNKNOWN_PROVIDER";
    },
    /INVALID_REAL_POLL_IMAGE_PROVENANCE/
  );
});

test("16: Missing author rejected", async () => {
  await rejectBeforeRequest(
    fixture => {
      fixture.image.provenance[0].author = "";
    },
    /INVALID_REAL_POLL_IMAGE_PROVENANCE/
  );
});

test("17: Missing licence URL rejected", async () => {
  await rejectBeforeRequest(
    fixture => {
      fixture.image.provenance[0].licenseUrl = "";
    },
    /INVALID_REAL_POLL_IMAGE_PROVENANCE/
  );
});

test("18: Duplicate source photograph rejected", async () => {
  await rejectBeforeRequest(
    fixture => {
      fixture.image.provenance[1].sourceUrl =
        fixture.image.provenance[0].sourceUrl;
    },
    /INVALID_REAL_POLL_IMAGE_PROVENANCE/
  );
});

for (const check of checks) {
  test(
    "Visual rejection: " + check,
    async () => {
      const service = loadVerifier({
        data: {
          ...passingChecks(),
          [check]: false,
        },
      });

      await assert.rejects(
        verify(service, await makeFixture()),
        /REAL_POLL_IMAGE_VISUAL_VERIFICATION_FAILED/
      );

      assert.equal(service.calls.length, 1);
    }
  );
}

test("28: Missing visual check rejected", async () => {
  const data = passingChecks();

  delete data.balancedPresentation;

  const service = loadVerifier({ data });

  await assert.rejects(
    verify(service, await makeFixture()),
    /REAL_POLL_IMAGE_VISUAL_VERIFICATION_FAILED/
  );
});

test("29: Non-boolean visual response rejected", async () => {
  const service = loadVerifier({
    data: {
      ...passingChecks(),
      sportRelevant: "true",
    },
  });

  await assert.rejects(
    verify(service, await makeFixture()),
    /REAL_POLL_IMAGE_VISUAL_VERIFICATION_FAILED/
  );
});

test("30: Null provider response rejected", async () => {
  const service = loadVerifier({
    data: null,
  });

  await assert.rejects(
    verify(service, await makeFixture()),
    /REAL_POLL_IMAGE_VISUAL_VERIFICATION_FAILED/
  );
});

test("31: Missing verification model rejected", async () => {
  const service = loadVerifier({
    model: "",
  });

  await assert.rejects(
    verify(service, await makeFixture()),
    /REAL_POLL_IMAGE_VISUAL_VERIFICATION_FAILED/
  );
});

test("32: Provider failure propagates", async () => {
  const service = loadVerifier({
    error: new Error("TEST_PROVIDER_UNAVAILABLE"),
  });

  await assert.rejects(
    verify(service, await makeFixture()),
    /TEST_PROVIDER_UNAVAILABLE/
  );

  assert.equal(service.calls.length, 1);
});

test("33: Verification uses one bounded AI request", async () => {
  const service = loadVerifier();

  await verify(
    service,
    await makeFixture()
  );

  assert.equal(service.calls.length, 1);

  const request = service.calls[0];

  assert.equal(request.maxOutputTokens, 1024);
  assert.equal(request.temperature, 0.1);
  assert.equal(request.image.mimeType, "image/webp");

  assert.equal(
    request.responseSchema.required.length,
    checks.length
  );
});

test("34: Visual prompt prohibits face identification", async () => {
  const service = loadVerifier();

  await verify(
    service,
    await makeFixture()
  );

  assert.match(
    service.calls[0].prompt,
    /Do not identify people by their faces/
  );

  assert.match(
    service.calls[0].prompt,
    /Natural club badges/
  );

  assert.match(
    service.calls[0].prompt,
    /Return false when uncertain/
  );
});

test("35: Daily usage limit failure propagates", async () => {
  const service = loadVerifier({
    error: new Error("DAILY_TEXT_LIMIT_REACHED"),
  });

  await assert.rejects(
    verify(service, await makeFixture()),
    /DAILY_TEXT_LIMIT_REACHED/
  );

  assert.equal(service.calls.length, 1);
});
