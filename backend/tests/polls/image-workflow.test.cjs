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
      console: { warn() {} },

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



const subjects = [
  { type: "PLAYER", name: "Lionel Messi", sport: "Football" },
  { type: "PLAYER", name: "Cristiano Ronaldo", sport: "Football" },
];

const selection = {
  mode: "COMPARISON",
  subjects,
};

const content = {
  sport: "Football",
  question: "Lionel Messi or Cristiano Ronaldo?",
  options: ["Lionel Messi", "Cristiano Ronaldo"],
};

const verification = {
  verified: true,
  contentFingerprint: "test-fingerprint",
};

function fixture(options = {}) {
  const calls = {
    search: 0,
    download: 0,
    compose: 0,
    verify: 0,
    ownership: 0,
  };

  let enabled = options.enabled !== false;

  const provenance = subjects.map((subject, index) => ({
    sourceType: "REAL_IMAGE",
    provider: "WIKIMEDIA_COMMONS",
    subjectName: subject.name,
    subjectType: subject.type,
    title: subject.name + " photograph",
    author: "Test photographer",
    license: "CC BY 4.0",
    licenseUrl: "https://creativecommons.org/licenses/by/4.0/",
    sourceUrl: `https://commons.wikimedia.org/wiki/File:Test${index}.jpg`,
    imageUrl: `https://upload.wikimedia.org/wikipedia/commons/a/ab/Test${index}.jpg`,
    mimeType: "image/jpeg",
  }));

  if (options.longCredit) {
    provenance[0].author = "A".repeat(2100);
  }

  const service = loadModule(
    "real-image-selection-service.ts",
    {
      "./real-image-config": {
        isPollRealImageEnabled: () => enabled,
      },

      "./hybrid-subject-service": {
        resolvePollImageSelection: async () =>
          options.neutral
            ? { mode: "GENERAL_SPORT", subjects: [] }
            : selection,
      },

      "./wikimedia-image-service": {
        async searchLicensedPollImages(subject) {
          calls.search++;

          if (options.searchError) {
            throw new Error("PROVIDER_UNAVAILABLE");
          }

          const index = subjects.findIndex(
            item => item.name === subject.name
          );

          if (options.missing && index === 1) return [];

          if (options.duplicate && index === 1) {
            return [provenance[0]];
          }

          return [provenance[index]];
        },

        async downloadLicensedPollImage(candidate) {
          calls.download++;

          if (options.downloadError) {
            throw new Error("DOWNLOAD_FAILED");
          }

          return {
            bytes: Buffer.from(candidate.subjectName),
            mimeType: "image/jpeg",
          };
        },
      },

      "./photo-composition-service": {
        async composePollPhotographs(selected, photos) {
          calls.compose++;

          assert.equal(photos.length, subjects.length);

          return {
            processed: { bytes: Buffer.from("test-image") },
            provenance: photos.map(photo => photo.provenance),
            source: "REAL_IMAGE",
            model: "wikimedia-commons",
            mode: selected.mode,
          };
        },
      },

      "./real-image-verifier": {
        async verifyRealPollImage() {
          calls.verify++;

          if (options.verifyError) {
            throw new Error("VISUAL_VERIFICATION_FAILED");
          }

          if (options.disableDuringVerification) {
            enabled = false;
          }

          return {
            verified: options.rejected !== true,
            verificationModel: "gemini-3.1-flash-lite",
            verifiedAt: new Date().toISOString(),
          };
        },
      },
    }
  );

  const run = () => service.selectRealPollImage(
    content,
    verification,
    async () => {
      calls.ownership++;

      if (options.leaseLost) {
        throw new Error("JOB_LEASE_LOST");
      }
    }
  );

  return { run, calls };
}

test("Complete comparison selects both photographs", async () => {
  const { run, calls } = fixture();
  const result = await run();

  assert.equal(result.source, "REAL_IMAGE");
  assert.equal(result.provenance.length, 2);
  assert.equal(calls.search, 2);
  assert.equal(calls.download, 2);
  assert.equal(calls.compose, 1);
  assert.equal(calls.verify, 1);
  assert.match(result.imageAttribution, /Lionel Messi/);
  assert.match(result.imageAttribution, /Cristiano Ronaldo/);
});

for (const [name, options] of [
  ["Disabled real photographs", { enabled: false }],
  ["Neutral subject selection", { neutral: true }],
  ["Missing competitor photograph", { missing: true }],
  ["Duplicate photograph", { duplicate: true }],
  ["Failed photograph download", { downloadError: true }],
  ["Excessive attribution length", { longCredit: true }],
]) {
  test(name + " returns safe fallback", async () => {
    const { run, calls } = fixture(options);
    assert.equal(await run(), null);
    assert.equal(calls.verify, 0);
  });
}

test("Visual rejection prevents photograph selection", async () => {
  const { run } = fixture({ rejected: true });
  assert.equal(await run(), null);
});

test("Disabling real images during verification prevents selection", async () => {
  const { run } = fixture({
    disableDuringVerification: true,
  });

  assert.equal(await run(), null);
});

test("Provider failure propagates to hybrid fallback", async () => {
  const { run } = fixture({ searchError: true });
  await assert.rejects(run(), /PROVIDER_UNAVAILABLE/);
});

test("Visual verification failure propagates to hybrid fallback", async () => {
  const { run } = fixture({ verifyError: true });
  await assert.rejects(run(), /VISUAL_VERIFICATION_FAILED/);
});

test("Lost worker ownership stops image retrieval", async () => {
  const { run, calls } = fixture({ leaseLost: true });

  await assert.rejects(run(), /JOB_LEASE_LOST/);
  assert.equal(calls.search, 0);
});

function hybridFixture(options = {}) {
  const calls = {
    real: 0,
    generative: 0,
    internal: 0,
    lease: 0,
  };

  class PollImageError extends Error {
    constructor(code) {
      super(code);
      this.code = code;
    }
  }

  const service = loadModule(
    "hybrid-image-service.ts",
    {
      "./real-image-selection-service": {
        async selectRealPollImage() {
          calls.real++;

          if (options.realError) {
            throw new Error("REAL_IMAGE_UNAVAILABLE");
          }

          if (options.realMissing) return null;

          return {
            processed: { bytes: Buffer.from("real") },
            source: "REAL_IMAGE",
            model: "wikimedia-commons",
            imageAttribution: "Test credits",
            provenance: [],
            selection,
            mode: "COMPARISON",
          };
        },
      },

      "./real-image-config": {
        isPollRealImageEnabled: () =>
          options.realEnabled !== false,
      },

      "./image-verifier": {
        verifyGenerativePollImage: async () => {
          if (options.generativeRejected) {
            throw new Error("VISUAL_REJECTION");
          }
        },
      },

      "./config": {
        isPollAutomationEnabled: () => true,
        isPollInternalImageEnabled: () =>
          options.internalEnabled !== false,
        isPollGenerativeImageEnabled: () =>
          options.generativeEnabled !== false,
      },

      "./image-generator": {
        PollImageError,
        async generatePollImage() {
          calls.generative++;
          return { model: "test-generative" };
        },
      },

      "./internal-image-generator": {
        async generateInternalPollImage() {
          calls.internal++;
          return { model: "test-internal" };
        },
      },

      "./image-processor": {
        processPollImage: async raw => raw,
      },

      "./job-service": {
        async renewPollJobLease() {
          calls.lease++;

          if (options.leaseLost && calls.lease >= 2) {
            throw new Error("JOB_LEASE_LOST");
          }
        },
      },

      "./content-fingerprint": {
        createPollVerificationFingerprint:
          () => "test-fingerprint",
      },
    }
  );

  const job = {
    stage: "GENERATING_IMAGE",
    generatedContent: JSON.stringify(content),
    verificationData: JSON.stringify(verification),
    imageManifest: null,
  };

  return {
    calls,
    run: () => service.selectPollImage(
      job,
      content,
      verification
    ),
  };
}

test("Real photograph takes priority over illustrations", async () => {
  const { run, calls } = hybridFixture();

  assert.equal((await run()).source, "REAL_IMAGE");
  assert.equal(calls.generative, 0);
  assert.equal(calls.internal, 0);
});

test("Unavailable real photograph uses generative fallback", async () => {
  const { run } = hybridFixture({ realMissing: true });

  assert.equal((await run()).source, "GENERATIVE_IMAGE");
});

test("Real provider failure uses generative fallback", async () => {
  const { run } = hybridFixture({ realError: true });

  assert.equal((await run()).source, "GENERATIVE_IMAGE");
});

test("Rejected generative image uses internal fallback", async () => {
  const { run } = hybridFixture({
    realMissing: true,
    generativeRejected: true,
  });

  assert.equal((await run()).source, "INTERNAL_GRAPHIC");
});

test("Disabled external image modes preserve internal graphics", async () => {
  const { run, calls } = hybridFixture({
    realEnabled: false,
    generativeEnabled: false,
  });

  assert.equal((await run()).source, "INTERNAL_GRAPHIC");
  assert.equal(calls.real, 0);
  assert.equal(calls.generative, 0);
});

test("No available image mode fails safely", async () => {
  const { run } = hybridFixture({
    realEnabled: false,
    generativeEnabled: false,
    internalEnabled: false,
  });

  await assert.rejects(run(), /NO_POLL_IMAGE_MODE_AVAILABLE/);
});

test("Lost lease prevents fallback publication", async () => {
  const { run, calls } = hybridFixture({
    realError: true,
    leaseLost: true,
  });

  await assert.rejects(run(), /JOB_LEASE_LOST/);
  assert.equal(calls.generative, 0);
  assert.equal(calls.internal, 0);
});
