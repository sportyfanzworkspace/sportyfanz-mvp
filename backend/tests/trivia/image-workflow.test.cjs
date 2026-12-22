const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const crypto = require("node:crypto");
const sharp = require("sharp");

const root = path.resolve(
  __dirname,
  "../../src/lib/trivia/ai"
);

function createLoader(mocks = {}, env = {}) {
  const cache = new Map();

  const allowed = new Set([
    "real-image-selection-service",
    "image-selection-service",
    "image-subject-service",
    "image-verifier",
    "hybrid-image-config",
    "image-publication-policy",
    "image-attribution-service",
    "photo-composition-service",
    "photo-identity-service",
    "verified-image-service",
    "image-preview-fingerprint",
  ]);

  function load(name) {
    if (!allowed.has(name)) {
      throw new Error(
        "Unexpected local dependency: " + name
      );
    }

    if (cache.has(name)) {
      return cache.get(name).exports;
    }

    const filename =
      path.join(root, name + ".ts");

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

    const module = { exports: {} };
    cache.set(name, module);

    const execute = vm.runInThisContext(
      "(function(require,module,exports,process,fetch){" +
      compiled +
      "\n})",
      { filename }
    );

    execute(
      id => {
        if (id === "server-only") return {};
        if (id === "node:crypto") return crypto;
        if (id === "sharp") return sharp;

        if (
          Object.prototype.hasOwnProperty.call(
            mocks,
            id
          )
        ) {
          return mocks[id];
        }

        if (
          id === "@/lib/discovery/sync/database"
        ) {
          return {
            getDiscoveryPool() {
              throw new Error(
                "Database access prohibited"
              );
            },
          };
        }

        if (id.startsWith("./")) {
          return load(id.slice(2));
        }

        throw new Error(
          "Unexpected dependency: " + id
        );
      },
      module,
      module.exports,
      { env },
      () => {
        throw new Error(
          "External network access prohibited"
        );
      }
    );

    return module.exports;
  }

  return load;
}

const names = [
  "Lionel Messi",
  "Cristiano Ronaldo",
  "Neymar Junior",
  "Kylian Mbappe",
];

function question(count = 2) {
  return {
    sport: "FOOTBALL",
    difficulty: "EASY",
    topic: "Football careers",

    question:
      "Which competition featured " +
      names.slice(0, count).join(" and ") +
      " during their careers?",

    optionA: "Champions League",
    optionB: "Asian Cup",
    optionC: "Gold Cup",
    optionD: "Copa Libertadores",

    correctOption: "A",
    explanation: "Controlled fixture.",
    sourceUrls: [],
    imagePrompt: "Sports illustration",

    imageSelection: {
      mode: count === 1
        ? "SINGLE"
        : "COMPARISON",

      subjects: names.slice(0, count).map(
        name => ({
          type: "PLAYER",
          name,
        })
      ),
    },
  };
}

function provenance(name, index) {
  return {
    sourceType: "REAL_IMAGE",
    provider: "WIKIMEDIA_COMMONS",
    subjectName: name,
    subjectType: "PLAYER",

    imageUrl:
      `https://upload.wikimedia.org/test/photo-${index}.jpg`,

    sourceUrl:
      `https://commons.wikimedia.org/wiki/File:Photo-${index}.jpg`,

    title: `${name} photograph`,
    author: "Fixture photographer",
    license: "CC BY 4.0",

    licenseUrl:
      "https://creativecommons.org/licenses/by/4.0/",

    attribution: "Fixture attribution",
    mimeType: "image/jpeg",
  };
}

function fixture(options = {}) {
  const calls = {
    search: 0,
    download: 0,
    compose: 0,
    ownership: 0,
  };

  const env = {
    AI_TRIVIA_IMAGE_MODE: "HYBRID",
    AI_TRIVIA_REAL_IMAGES_ENABLED: "true",
    AI_TRIVIA_INTERNAL_IMAGES_ENABLED: "true",

    AI_TRIVIA_REAL_IMAGE_PUBLICATION_ENABLED:
      "true",

    ...options.env,
  };

  const load = createLoader({
    "./wikimedia-image-service": {
      async searchLicensedSportsImages(subject) {
        calls.search++;

        if (options.searchError) {
          throw new Error("SEARCH_UNAVAILABLE");
        }

        const index =
          names.indexOf(subject.name);

        if (
          options.missing &&
          index === 1
        ) {
          return [];
        }

        const candidates = Array.from(
          { length: 5 },
          (_, offset) =>
            provenance(
              subject.name,
              index * 10 + offset
            )
        );

        if (options.unsafeMetadata) {
          for (const candidate of candidates) {
            candidate.title =
              "Champions League photograph";
          }
        }

        if (options.wrongSubject) {
          for (const candidate of candidates) {
            candidate.subjectName =
              "Unrelated Player";
          }
        }

        if (
          options.duplicateSources &&
          index === 1
        ) {
          for (const candidate of candidates) {
            candidate.sourceUrl =
              provenance(names[0], 0).sourceUrl;
          }
        }

        if (
          options.canonicalDuplicateSources &&
          index === 1
        ) {
          for (const candidate of candidates) {
            candidate.sourceUrl =
              provenance(names[0], 0).sourceUrl +
              "#details";
          }
        }

        if (
          options.canonicalDuplicateImages &&
          index === 1
        ) {
          for (const candidate of candidates) {
            candidate.imageUrl =
              provenance(names[0], 0).imageUrl +
              "?size=800";
          }
        }

        if (options.disableAfterSearch) {
          env.AI_TRIVIA_REAL_IMAGE_PUBLICATION_ENABLED =
            "false";
        }

        return candidates;
      },

      async downloadLicensedSportsImage(photo) {
        calls.download++;

        if (
          options.downloadError ||
          (
            options.firstDownloadFails &&
            calls.download === 1
          )
        ) {
          throw new Error("DOWNLOAD_UNAVAILABLE");
        }

        if (options.disableAfterDownload) {
          env.AI_TRIVIA_REAL_IMAGE_PUBLICATION_ENABLED =
            "false";
        }

        return {
          bytes: Buffer.from(
            options.duplicateBytes
              ? "same-photograph"
              : photo.imageUrl
          ),

          mimeType: "image/jpeg",
          model: "wikimedia-commons",
          totalTokens: null,
        };
      },
    },

    "./photo-composition-service": {
      async composeTriviaPhotographs(
        selection,
        photos
      ) {
        calls.compose++;

        if (options.compositionError) {
          throw new Error("COMPOSITION_FAILED");
        }

        if (options.disableAfterComposition) {
          env.AI_TRIVIA_REAL_IMAGE_PUBLICATION_ENABLED =
            "false";
        }

        return {
          source: "REAL_IMAGE",
          model: "wikimedia-commons",
          mode: selection.mode,

          provenance: photos.map(
            photo => photo.provenance
          ),

          processed: {
            bytes: Buffer.from("fixture-composition"),
            mimeType: "image/webp",
            width: 1200,
            height: 675,
            sizeBytes: 19,
          },
        };
      },
    },
  }, env);

  const service =
    load("real-image-selection-service");

  async function ownership() {
    calls.ownership++;

    if (
      options.loseOwnershipAt &&
      calls.ownership >= options.loseOwnershipAt
    ) {
      throw new Error("WORKER_OWNERSHIP_LOST");
    }
  }

  return {
    calls,
    env,

    run(q = question()) {
      return service.selectRealTriviaPhotographs(
        q,
        ownership
      );
    },
  };
}

for (const count of [1, 2, 3, 4]) {
  test(
    `Retrieve complete ${count}-photo selection`,
    async () => {
      const f = fixture();

      const result =
        await f.run(question(count));

      assert.ok(result);

      assert.equal(
        result.provenance.length,
        count
      );

      assert.equal(f.calls.search, count);
      assert.equal(f.calls.download, count);
      assert.equal(f.calls.compose, 1);

      assert.deepEqual(
        result.provenance.map(
          photo => photo.subjectName
        ),
        names.slice(0, count)
      );
    }
  );
}

test("Neutral selection makes no provider calls", async () => {
  const f = fixture();
  const q = question();

  q.imageSelection = {
    mode: "GENERAL_SPORT",
    subjects: [],
  };

  assert.equal(await f.run(q), null);
  assert.equal(f.calls.search, 0);
  assert.equal(f.calls.download, 0);
  assert.equal(f.calls.compose, 0);
});

test("Disabled retrieval makes no provider calls", async () => {
  const f = fixture({
    env: {
      AI_TRIVIA_REAL_IMAGES_ENABLED: "false",
    },
  });

  assert.equal(await f.run(), null);
  assert.equal(f.calls.search, 0);
});

test("Disabled publication makes no provider calls", async () => {
  const f = fixture({
    env: {
      AI_TRIVIA_REAL_IMAGE_PUBLICATION_ENABLED:
        "false",
    },
  });

  assert.equal(await f.run(), null);
  assert.equal(f.calls.search, 0);
});

test("Internal mode makes no provider calls", async () => {
  const f = fixture({
    env: {
      AI_TRIVIA_IMAGE_MODE: "INTERNAL",
    },
  });

  assert.equal(await f.run(), null);
  assert.equal(f.calls.search, 0);
});

test("Search failure returns no composition", async () => {
  const f = fixture({
    searchError: true,
  });

  assert.equal(await f.run(), null);
  assert.equal(f.calls.download, 0);
  assert.equal(f.calls.compose, 0);
});

test("Missing subject prevents partial composition", async () => {
  const f = fixture({
    missing: true,
  });

  assert.equal(await f.run(), null);
  assert.equal(f.calls.compose, 0);
});

test("Download attempts are bounded", async () => {
  const f = fixture({
    downloadError: true,
  });

  assert.equal(await f.run(), null);
  assert.equal(f.calls.download, 2);
  assert.equal(f.calls.compose, 0);
});

test("Recover using second licensed candidate", async () => {
  const f = fixture({
    firstDownloadFails: true,
  });

  assert.ok(await f.run());
  assert.equal(f.calls.download, 3);
  assert.equal(f.calls.compose, 1);
});

test("Unsafe metadata rejected before download", async () => {
  const f = fixture({
    unsafeMetadata: true,
  });

  assert.equal(await f.run(), null);
  assert.equal(f.calls.download, 0);
});

test("Incorrect subject rejected before download", async () => {
  const f = fixture({
    wrongSubject: true,
  });

  assert.equal(await f.run(), null);
  assert.equal(f.calls.download, 0);
});

test("Duplicate sources prevent partial publication", async () => {
  const f = fixture({
    duplicateSources: true,
  });

  assert.equal(await f.run(), null);
  assert.equal(f.calls.download, 1);
  assert.equal(f.calls.compose, 0);
});

test("Duplicate image bytes prevent composition", async () => {
  const f = fixture({
    duplicateBytes: true,
  });

  assert.equal(await f.run(), null);
  assert.equal(f.calls.download, 3);
  assert.equal(f.calls.compose, 0);
});

test("Publication disabled during search", async () => {
  const f = fixture({
    disableAfterSearch: true,
  });

  assert.equal(await f.run(), null);
  assert.equal(f.calls.download, 0);
});

test("Publication disabled during download", async () => {
  const f = fixture({
    disableAfterDownload: true,
  });

  assert.equal(
    await f.run(question(1)),
    null
  );

  assert.equal(f.calls.compose, 0);
});

test("Publication disabled during composition", async () => {
  const f = fixture({
    disableAfterComposition: true,
  });

  assert.equal(await f.run(), null);
  assert.equal(f.calls.compose, 1);
});

test("Composition failure propagates", async () => {
  const f = fixture({
    compositionError: true,
  });

  await assert.rejects(
    f.run(),
    /COMPOSITION_FAILED/
  );
});

for (const checkpoint of [1, 2, 3, 4, 5, 6]) {
  test(
    `Worker ownership loss at checkpoint ${checkpoint}`,
    async () => {
      const f = fixture({
        loseOwnershipAt: checkpoint,
      });

      await assert.rejects(
        f.run(question(1)),
        /WORKER_OWNERSHIP_LOST/
      );

      assert.equal(
        f.calls.ownership,
        checkpoint
      );
    }
  );
}

const checks = [
  "sportsRelevant",
  "subjectRelevant",
  "answerProtected",
  "generalAudienceSafe",
  "noReadableText",
  "noWatermarks",
  "identityAppropriate",
  "noMisleadingHistoricalDepiction",
  "acceptableVisualQuality",
];

function approval(overrides = {}) {
  return {
    verdict: "APPROVED",
    previewSafe: true,

    ...Object.fromEntries(
      checks.map(check => [check, true])
    ),

    ...overrides,
  };
}

function verifier(data, providerError = false) {
  const requests = [];

  const load = createLoader({
    "./gemini-client": {
      async generateTriviaJSON(request) {
        requests.push(request);

        if (providerError) {
          throw new Error("VERIFIER_UNAVAILABLE");
        }

        return {
          data,
          model: "fixture-verifier",
        };
      },
    },
  });

  return {
    ...load("image-verifier"),
    requests,
  };
}

async function processedImage() {
  const bytes = await sharp({
    create: {
      width: 1200,
      height: 675,
      channels: 3,
      background: "#062f49",
    },
  }).webp().toBuffer();

  return {
    bytes,
    mimeType: "image/webp",
    width: 1200,
    height: 675,
    sizeBytes: bytes.length,
  };
}

const request = {
  kind: "QUESTION",
  question: question(),
};

const realSource = {
  sourceType: "REAL_IMAGE",

  provenance: [
    provenance(names[0], 0),
    provenance(names[1], 1),
  ],
};

test("All required visual checks approve", () => {
  const v = verifier(approval());

  assert.equal(
    v.assessTriviaImageVerification(
      approval()
    ).verified,
    true
  );
});

for (const check of checks) {
  test(
    `Reject failed visual check: ${check}`,
    () => {
      const v = verifier(approval());

      assert.equal(
        v.assessTriviaImageVerification(
          approval({ [check]: false })
        ).verified,
        false
      );
    }
  );

  test(
    `Reject missing visual check: ${check}`,
    () => {
      const v = verifier(approval());
      const response = approval();

      delete response[check];

      assert.equal(
        v.assessTriviaImageVerification(
          response
        ).verified,
        false
      );
    }
  );
}

test("Reject malformed verifier responses", () => {
  const v = verifier(approval());

  for (const response of [
    null,
    undefined,
    [],
    {},
    "APPROVED",
    true,
  ]) {
    assert.equal(
      v.assessTriviaImageVerification(
        response
      ).verified,
      false
    );
  }
});

test("Approved comparison uses one visual request", async () => {
  const v = verifier(approval());

  const result = await v.verifyTriviaImage(
    await processedImage(),
    request,
    realSource
  );

  assert.equal(result.verified, true);
  assert.equal(result.previewSafe, true);
  assert.equal(v.requests.length, 1);

  const sent = v.requests[0];

  assert.ok(
    sent.responseSchema.required.includes(
      "previewSafe"
    )
  );

  assert.ok(sent.prompt.includes(names[0]));
  assert.ok(sent.prompt.includes(names[1]));
});

test("Approved image can have unsafe preview", async () => {
  const v = verifier(
    approval({ previewSafe: false })
  );

  const result = await v.verifyTriviaImage(
    await processedImage(),
    request,
    realSource
  );

  assert.equal(result.verified, true);
  assert.equal(result.previewSafe, false);
});

test("Missing preview approval defaults to false", async () => {
  const response = approval();
  delete response.previewSafe;

  const v = verifier(response);

  const result = await v.verifyTriviaImage(
    await processedImage(),
    request,
    realSource
  );

  assert.equal(result.verified, true);
  assert.equal(result.previewSafe, false);
});

test("Non-Boolean preview approval rejected", async () => {
  const v = verifier(
    approval({ previewSafe: "true" })
  );

  const result = await v.verifyTriviaImage(
    await processedImage(),
    request,
    realSource
  );

  assert.equal(result.previewSafe, false);
});

test("Rejected image cannot become approved preview", async () => {
  const v = verifier(
    approval({
      answerProtected: false,
      previewSafe: true,
    })
  );

  const result = await v.verifyTriviaImage(
    await processedImage(),
    request,
    realSource
  );

  assert.equal(result.verified, false);
  assert.equal(result.previewSafe, false);
});

test("Real photograph requires provenance", async () => {
  const v = verifier(approval());

  await assert.rejects(
    v.verifyTriviaImage(
      await processedImage(),
      request,
      {
        sourceType: "REAL_IMAGE",
        provenance: null,
      }
    )
  );

  assert.equal(v.requests.length, 0);
});

test("Reject excessive photograph count", async () => {
  const v = verifier(approval());

  await assert.rejects(
    v.verifyTriviaImage(
      await processedImage(),
      request,
      {
        sourceType: "REAL_IMAGE",
        provenance: Array.from(
          { length: 5 },
          (_, index) =>
            provenance(names[0], index)
        ),
      }
    )
  );

  assert.equal(v.requests.length, 0);
});

test("Reject oversized image before AI request", async () => {
  const v = verifier(approval());
  const image = await processedImage();

  image.bytes = Buffer.alloc(1048577);

  await assert.rejects(
    v.verifyTriviaImage(
      image,
      request,
      realSource
    )
  );

  assert.equal(v.requests.length, 0);
});

test("Reject invalid MIME before AI request", async () => {
  const v = verifier(approval());
  const image = await processedImage();

  image.mimeType = "image/jpeg";

  await assert.rejects(
    v.verifyTriviaImage(
      image,
      request,
      realSource
    )
  );

  assert.equal(v.requests.length, 0);
});

test("Visual provider failure propagates", async () => {
  const v = verifier(approval(), true);

  await assert.rejects(
    v.verifyTriviaImage(
      await processedImage(),
      request,
      realSource
    ),
    /VERIFIER_UNAVAILABLE/
  );

  assert.equal(v.requests.length, 1);
});



// VERIFIED IMAGE PRODUCTION REGRESSIONS

async function productionFixture(options = {}) {
  const env = {
    AI_TRIVIA_IMAGE_MODE: "HYBRID",
    AI_TRIVIA_REAL_IMAGES_ENABLED: "true",
    AI_TRIVIA_INTERNAL_IMAGES_ENABLED: "true",
    AI_TRIVIA_REAL_IMAGE_PUBLICATION_ENABLED: "true",
  };

  const calls = {
    verification: 0,
    fallback: 0,
    upload: 0,
    ownership: 0,
  };

  const original = {
    ...question(2),
    sport: "Football",
  };

  const bytes = await sharp({
    create: {
      width: 1200,
      height: 675,
      channels: 3,
      background: "#062f49",
    },
  }).webp().toBuffer();

  const neutralBytes = await sharp({
    create: {
      width: 1200,
      height: 675,
      channels: 3,
      background: "#e0b020",
    },
  }).webp().toBuffer();

  assert.notDeepEqual(bytes, neutralBytes);

  const uploadedFiles = [];

  const processed = {
    bytes,
    mimeType: "image/webp",
    width: 1200,
    height: 675,
    sizeBytes: bytes.length,
  };

  const realCandidate = {
    sourceType: "REAL_IMAGE",
    image: {
      bytes,
      mimeType: "image/webp",
      model: "wikimedia-commons",
      totalTokens: null,
    },
    processedComposition: processed,
    provenance: [
      provenance(names[0], 0),
      provenance(names[1], 1),
    ],
    fallbackReason: null,
  };

  if (options.mutateProvenance) {
    options.mutateProvenance(
      realCandidate.provenance
    );
  }

  const uploadedUrl =
    "https://www.sportyfanz.com/uploads/" +
    "sportyfanz/trivia/" +
    "12345678-1234-1234-1234-123456789abc.webp";

  const ownershipError =
    new Error("CONTROLLED_OWNERSHIP_LOSS");

  const load = createLoader({
    "./hybrid-image-service": {
      async createHybridImageCandidate() {
        return realCandidate;
      },

      async createNeutralImageFallback(reason) {
        calls.fallback++;

        return {
          sourceType: "INTERNAL_GRAPHIC",
          image: {
            bytes: neutralBytes,
            mimeType: "image/webp",
            model: "sportyfanz-neutral-svg-v1",
            totalTokens: null,
          },
          provenance: null,
          fallbackReason: reason,
        };
      },
    },

    "./image-processor": {
      async processTriviaImage(image) {
        return {
          ...processed,
          bytes: image.bytes,
          sizeBytes: image.bytes.length,
        };
      },
    },

    "./request-budget-context": {
      async withOptionalTriviaBudget(callback) {
        return callback();
      },
    },

    "./image-verifier": {
      async verifyTriviaImage() {
        calls.verification++;

        if (options.mutateDuringVerification) {
          options.mutateDuringVerification(
            realCandidate.provenance
          );
        }

        if (options.disableDuringVerification) {
          env[options.disableDuringVerification] =
            "false";
        }

        if (options.verifierError) {
          throw new Error(
            "CONTROLLED_VERIFIER_FAILURE"
          );
        }

        return {
          verified: !options.rejectImage,
          previewSafe: true,
          reason: "CONTROLLED_FIXTURE",
          model: "fixture-verifier",
          checkedAt: new Date().toISOString(),
        };
      },
    },

    "@/lib/uploads/qservers-ftps": {
      async uploadVerifiedTriviaImageToQServers(file) {
        calls.upload++;
        assert.equal(file.type, "image/webp");
        const uploaded = Buffer.from(
          await file.arrayBuffer()
        );

        assert.equal(file.size, uploaded.length);

        uploadedFiles.push(uploaded);

        if (options.disableDuringUpload) {
          env[options.disableDuringUpload] =
            "false";
        }

        return options.invalidUploadUrl
          ? "https://example.invalid/photo.webp"
          : uploadedUrl;
      },
    },
  }, env);

  const {
    generateVerifiedTriviaImage,
  } = load("verified-image-service");

  const request = {
    generation: {
      kind: "QUESTION",
      sport: original.sport,
      prompt: original.imagePrompt,
    },

    verification: {
      kind: "QUESTION",
      question: original,
    },

    async assertOwnership() {
      calls.ownership++;

      // A transient failure occurs only once.
      // Subsequent underlying checks would pass.
      if (
        calls.ownership === options.failOwnershipAt
      ) {
        throw ownershipError;
      }
    },
  };

  return {
    calls,
    env,
    original,
    ownershipError,
    uploadedFiles,
    realBytes: bytes,
    neutralBytes,

    run() {
      return generateVerifiedTriviaImage(request);
    },
  };
}

test("Verified real composition uploads exactly once", async () => {
  const fixture = await productionFixture();

  const result = await fixture.run();

  assert.equal(result.sourceType, "REAL_IMAGE");
  assert.equal(result.verified, true);
  assert.equal(result.previewSafe, true);
  assert.equal(result.provenance.length, 2);
  assert.match(
    result.previewQuestionFingerprint,
    /^[0-9a-f]{64}$/
  );

  assert.deepEqual(
    result.previewImageSelection,
    fixture.original.imageSelection
  );

  assert.equal(fixture.calls.verification, 1);
  assert.equal(fixture.calls.upload, 1);
  assert.equal(fixture.calls.fallback, 0);
});

for (const flag of [
  "AI_TRIVIA_REAL_IMAGES_ENABLED",
  "AI_TRIVIA_REAL_IMAGE_PUBLICATION_ENABLED",
]) {
  test(`Disabled ${flag} prevents real storage`, async () => {
    const fixture = await productionFixture();

    fixture.env[flag] = "false";

    const result = await fixture.run();

    assert.equal(
      result.sourceType,
      "INTERNAL_GRAPHIC"
    );

    assert.equal(result.provenance, null);
    assert.equal(result.previewSafe, false);
    assert.equal(fixture.calls.verification, 0);
    assert.equal(fixture.calls.fallback, 1);
    assert.equal(fixture.calls.upload, 1);
  });

  test(`Disable ${flag} during verification`, async () => {
    const fixture = await productionFixture({
      disableDuringVerification: flag,
    });

    const result = await fixture.run();

    assert.equal(
      result.sourceType,
      "INTERNAL_GRAPHIC"
    );

    assert.equal(
      result.fallbackReason,
      "REAL_IMAGE_STORAGE_DISABLED"
    );

    assert.equal(result.provenance, null);
    assert.equal(result.previewSafe, false);
    assert.equal(fixture.calls.verification, 1);
    assert.equal(fixture.calls.fallback, 1);
    assert.equal(fixture.calls.upload, 1);
  });

  test(`Disable ${flag} during upload`, async () => {
    const fixture = await productionFixture({
      disableDuringUpload: flag,
    });

    await assert.rejects(
      fixture.run(),
      /REAL_IMAGE_PUBLICATION_DISABLED_AFTER_UPLOAD/
    );

    assert.equal(fixture.calls.upload, 1);
    assert.equal(fixture.calls.fallback, 0);
  });
}

test("Rejected real image uses controlled fallback", async () => {
  const fixture = await productionFixture({
    rejectImage: true,
  });

  const result = await fixture.run();

  assert.equal(
    result.sourceType,
    "INTERNAL_GRAPHIC"
  );

  assert.equal(fixture.calls.verification, 1);
  assert.equal(fixture.calls.fallback, 1);
  assert.equal(fixture.calls.upload, 1);
});

test("Verifier failure uses controlled fallback", async () => {
  const fixture = await productionFixture({
    verifierError: true,
  });

  const result = await fixture.run();

  assert.equal(
    result.sourceType,
    "INTERNAL_GRAPHIC"
  );

  assert.equal(fixture.calls.verification, 1);
  assert.equal(fixture.calls.fallback, 1);
  assert.equal(fixture.calls.upload, 1);
});

for (const checkpoint of [1, 2, 3, 4, 5]) {
  test(
    `Transient ownership failure at checkpoint ${checkpoint}`,
    async () => {
      const fixture = await productionFixture({
        failOwnershipAt: checkpoint,
      });

      await assert.rejects(
        fixture.run(),
        error => error === fixture.ownershipError
      );

      assert.equal(fixture.calls.upload, 0);
      assert.equal(fixture.calls.fallback, 0);
    }
  );
}

test("Ownership failure after upload prevents publication", async () => {
  const fixture = await productionFixture({
    failOwnershipAt: 6,
  });

  await assert.rejects(
    fixture.run(),
    error => error === fixture.ownershipError
  );

  assert.equal(fixture.calls.upload, 1);
});

test("Reject invalid hosted image URL", async () => {
  const fixture = await productionFixture({
    invalidUploadUrl: true,
  });

  await assert.rejects(
    fixture.run(),
    /INVALID_VERIFIED_IMAGE_URL/
  );
});



test("Valid provenance preserves real photograph bytes", async () => {
  const fixture = await productionFixture();

  const result = await fixture.run();

  assert.equal(result.sourceType, "REAL_IMAGE");
  assert.equal(fixture.uploadedFiles.length, 1);

  assert.deepEqual(
    fixture.uploadedFiles[0],
    fixture.realBytes
  );

  assert.notDeepEqual(
    fixture.uploadedFiles[0],
    fixture.neutralBytes
  );
});

const invalidProvenanceCases = [
  ["unsupported licence", photos => {
    photos[0].license = "All rights reserved";
  }],

  ["incorrect licence URL", photos => {
    photos[0].licenseUrl =
      "https://example.invalid/licence";
  }],

  ["missing author", photos => {
    delete photos[0].author;
  }],

  ["missing title", photos => {
    delete photos[0].title;
  }],

  ["unsafe source host", photos => {
    photos[0].sourceUrl =
      "https://example.invalid/photo.jpg";
  }],

  ["unsafe download host", photos => {
    photos[0].imageUrl =
      "https://example.invalid/photo.jpg";
  }],

  ["incorrect provider", photos => {
    photos[0].provider = "UNKNOWN_PROVIDER";
  }],

  ["incorrect source type", photos => {
    photos[0].sourceType = "GENERATIVE_AI";
  }],

  ["incorrect subject", photos => {
    photos[0].subjectName = "Unrelated Player";
  }],

  ["incorrect subject type", photos => {
    photos[0].subjectType = "TEAM";
  }],

  ["incomplete comparison", photos => {
    photos.pop();
  }],

  ["reversed photograph order", photos => {
    photos.reverse();
  }],

  ["canonical duplicate source", photos => {
    photos[1].sourceUrl =
      photos[0].sourceUrl + "#details";
  }],

  ["canonical duplicate image", photos => {
    photos[1].imageUrl =
      photos[0].imageUrl + "?size=1200";
  }],

  ["empty attribution", photos => {
    photos[0].attribution = "   ";
  }],

  ["unsafe attribution markup", photos => {
    photos[0].attribution = "<script>invalid</script>";
  }],

  ["unsupported photograph MIME", photos => {
    photos[0].mimeType = "image/svg+xml";
  }],

  ["answer clue in second photograph", photos => {
    photos[1].title =
      "Champions League photograph";
  }],
];

for (const [label, mutate] of invalidProvenanceCases) {
  test(`Invalid provenance uses neutral bytes: ${label}`, async () => {
    const fixture = await productionFixture({
      mutateProvenance: mutate,
    });

    const result = await fixture.run();

    assert.equal(
      result.sourceType,
      "INTERNAL_GRAPHIC"
    );

    assert.equal(result.provenance, null);
    assert.equal(result.verified, true);

    assert.equal(
      result.fallbackReason,
      "INVALID_TRIVIA_PHOTO_PROVENANCE"
    );

    assert.equal(fixture.calls.verification, 0);
    assert.equal(fixture.calls.fallback, 1);
    assert.equal(fixture.calls.upload, 1);

    assert.deepEqual(
      fixture.uploadedFiles[0],
      fixture.neutralBytes
    );

    assert.notDeepEqual(
      fixture.uploadedFiles[0],
      fixture.realBytes
    );
  });
}

test("Provenance corruption during verification prevents upload", async () => {
  const fixture = await productionFixture({
    mutateDuringVerification(photos) {
      photos[0].license = "All rights reserved";
    },
  });

  await assert.rejects(
    fixture.run(),
    /INVALID_TRIVIA_PHOTO_PROVENANCE_BEFORE_UPLOAD/
  );

  assert.equal(fixture.calls.verification, 1);
  assert.equal(fixture.calls.upload, 0);
  assert.equal(fixture.uploadedFiles.length, 0);
});

test("Invalid provenance without internal fallback prevents upload", async () => {
  const fixture = await productionFixture({
    mutateProvenance(photos) {
      photos[0].license = "All rights reserved";
    },
  });

  fixture.env.AI_TRIVIA_INTERNAL_IMAGES_ENABLED =
    "false";

  await assert.rejects(fixture.run());

  assert.equal(fixture.calls.verification, 0);
  assert.equal(fixture.calls.upload, 0);
  assert.equal(fixture.uploadedFiles.length, 0);
});

for (const flag of [
  "AI_TRIVIA_REAL_IMAGES_ENABLED",
  "AI_TRIVIA_REAL_IMAGE_PUBLICATION_ENABLED",
]) {
  test(`Disabling ${flag} during verification uploads neutral bytes`, async () => {
    const fixture = await productionFixture({
      disableDuringVerification: flag,
    });

    const result = await fixture.run();

    assert.equal(
      result.sourceType,
      "INTERNAL_GRAPHIC"
    );

    assert.equal(fixture.calls.upload, 1);

    assert.deepEqual(
      fixture.uploadedFiles[0],
      fixture.neutralBytes
    );

    assert.notDeepEqual(
      fixture.uploadedFiles[0],
      fixture.realBytes
    );
  });
}


test("Canonical duplicate sources prevent retrieval", async () => {
  const f = fixture({
    canonicalDuplicateSources: true,
  });

  assert.equal(await f.run(), null);
  assert.equal(f.calls.search, 2);
  assert.equal(f.calls.download, 1);
  assert.equal(f.calls.compose, 0);
});

test("Canonical duplicate image URLs prevent retrieval", async () => {
  const f = fixture({
    canonicalDuplicateImages: true,
  });

  assert.equal(await f.run(), null);
  assert.equal(f.calls.search, 2);
  assert.equal(f.calls.download, 1);
  assert.equal(f.calls.compose, 0);
});
