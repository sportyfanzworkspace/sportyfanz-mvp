const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const sharp = require("sharp");
const crypto = require("node:crypto");

const root = path.resolve(
  __dirname,
  "../../src/lib/trivia/ai"
);

const cache = new Map();

let realImagesEnabled = true;

const isolatedEnv = {
  AI_TRIVIA_REAL_IMAGE_PUBLICATION_ENABLED: "true",
  AI_TRIVIA_REAL_IMAGES_ENABLED: "true",
};

const allowedModules = new Set([
  "image-selection-service",
  "image-subject-service",
  "photo-composition-service",
  "photo-identity-service",
  "image-publication-policy",
  "image-attribution-service",
  "image-preview-policy",
  "image-preview-fingerprint",
  "config",
  "../duration-validation",
]);

function load(name) {
  if (!allowedModules.has(name)) {
    throw new Error(
      "Unexpected local dependency: " + name
    );
  }

  if (cache.has(name)) {
    return cache.get(name).exports;
  }

  const filename = path.join(
    root,
    name + ".ts"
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
      if (id === "sharp") return sharp;
      if (id === "node:crypto") return crypto;

      if (id === "./hybrid-image-config") {
        return {
          getHybridImageConfig() {
            return {
              mode: "HYBRID",
              realImagesEnabled,
              internalImagesEnabled: true,
              maxProcessedBytes: 1048576,
              maxDownloadBytes: 8388608,
              width: 1200,
              height: 675,
            };
          },
        };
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

      if (id === "../duration-validation") {
        return load("../duration-validation");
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
    { env: isolatedEnv },
    () => {
      throw new Error(
        "External network access prohibited"
      );
    }
  );

  return module.exports;
}

const {
  validateTriviaImageSelection,
} = load("image-selection-service");

const {
  getTriviaPhotoPanels,
  composeTriviaPhotographs,
} = load("photo-composition-service");

const {
  isPublishableTriviaImage,
  isValidTriviaPhotoProvenance,
  hasAttributionAnswerClue,
} = load("image-publication-policy");

const {
  readPublicImageAttribution,
} = load("image-attribution-service");

const {
  readApprovedTriviaImagePreview,
} = load("image-preview-policy");

const {
  createTriviaPreviewFingerprint,
} = load("image-preview-fingerprint");

const names = [
  "Lionel Messi",
  "Cristiano Ronaldo",
  "Neymar Junior",
  "Kylian Mbappe",
];

const colors = [
  "#e02020",
  "#20e020",
  "#2020e0",
  "#e0e020",
];

const hostedUrl =
  "https://www.sportyfanz.com/uploads/" +
  "sportyfanz/trivia/" +
  "12345678-1234-1234-1234-123456789abc.webp";

function subject(index) {
  return {
    type: "PLAYER",
    name: names[index],
  };
}

function selection(count) {
  return {
    mode: count === 1
      ? "SINGLE"
      : "COMPARISON",

    subjects: Array.from(
      { length: count },
      (_, index) => subject(index)
    ),
  };
}

function question(count = 1) {
  return {
    sport: "Football",
    difficulty: "EASY",
    topic: "Football careers",

    question:
      "Which competition featured " +
      names.slice(0, count).join(" and ") +
      " during their careers?",

    optionA: "Champions League",
    optionB: "Copa Libertadores",
    optionC: "Asian Cup",
    optionD: "Gold Cup",

    correctOption: "A",
    explanation: "Controlled test fixture.",
    sourceUrls: [],
    imagePrompt: "Neutral sports illustration",
    imageSelection: selection(count),
  };
}

function provenance(index) {
  return {
    sourceType: "REAL_IMAGE",
    provider: "WIKIMEDIA_COMMONS",
    subjectName: names[index],
    subjectType: "PLAYER",

    imageUrl:
      "https://upload.wikimedia.org/test/photo-" +
      index + ".jpg",

    sourceUrl:
      "https://commons.wikimedia.org/wiki/File:Photo-" +
      index + ".jpg",

    title: names[index] + " photograph",
    author: "Fixture photographer " + index,
    license: "CC BY 4.0",

    licenseUrl:
      "https://creativecommons.org/licenses/by/4.0/",

    attribution: "Fixture credit " + index,
    mimeType: "image/jpeg",
  };
}

async function photo(index) {
  const bytes = await sharp({
    create: {
      width: 800,
      height: 600,
      channels: 3,
      background: colors[index],
    },
  }).jpeg().toBuffer();

  return {
    subject: subject(index),
    provenance: provenance(index),
    bytes,
    mimeType: "image/jpeg",
  };
}

async function photos(count) {
  return Promise.all(
    Array.from(
      { length: count },
      (_, index) => photo(index)
    )
  );
}

function manifest(count = 1) {
  return {
    verified: true,
    previewSafe: true,

    previewQuestionFingerprint:
      createTriviaPreviewFingerprint(
        question(count)
      ),

    previewImageSelection:
      selection(count),

    imageUrl: hostedUrl,
    fingerprint: "a".repeat(64),
    verifiedAt: new Date().toISOString(),
    generationModel: "wikimedia-commons",
    verificationModel: "fixture-verifier",
    width: 1200,
    height: 675,
    sizeBytes: 50000,
    sourceType: "REAL_IMAGE",

    provenance: Array.from(
      { length: count },
      (_, index) => provenance(index)
    ),
  };
}

function neutral(result) {
  assert.equal(result.mode, "GENERAL_SPORT");
  assert.deepEqual(result.subjects, []);
}

console.log(
  "PASS: Isolated image test harness loaded"
);

for (const count of [1, 2, 3, 4]) {
  test(
    `Valid selection with ${count} subjects`,
    () => {
      assert.deepEqual(
        validateTriviaImageSelection(
          selection(count),
          question(count)
        ),
        selection(count)
      );
    }
  );

  test(
    `Panel geometry for ${count} photographs`,
    () => {
      const panels =
        getTriviaPhotoPanels(count);

      assert.equal(panels.length, count);

      let area = 0;

      for (const panel of panels) {
        assert.ok(panel.left >= 0);
        assert.ok(panel.top >= 0);
        assert.ok(panel.width > 0);
        assert.ok(panel.height > 0);

        assert.ok(
          panel.left + panel.width <= 1200
        );

        assert.ok(
          panel.top + panel.height <= 675
        );

        area += panel.width * panel.height;
      }

      assert.equal(area, 1200 * 675);

      for (let i = 0; i < panels.length; i++) {
        for (
          let j = i + 1;
          j < panels.length;
          j++
        ) {
          const a = panels[i];
          const b = panels[j];

          const overlap =
            a.left < b.left + b.width &&
            b.left < a.left + a.width &&
            a.top < b.top + b.height &&
            b.top < a.top + a.height;

          assert.equal(overlap, false);
        }
      }
    }
  );

  test(
    `Compose ${count} photographs within 1 MB`,
    async () => {
      const result =
        await composeTriviaPhotographs(
          selection(count),
          await photos(count)
        );

      assert.equal(
        result.provenance.length,
        count
      );

      assert.equal(result.source, "REAL_IMAGE");
      assert.equal(result.model, "wikimedia-commons");

      assert.equal(
        result.mode,
        selection(count).mode
      );

      const output = result.processed;

      assert.equal(output.width, 1200);
      assert.equal(output.height, 675);
      assert.equal(output.mimeType, "image/webp");

      assert.ok(output.bytes.length > 0);
      assert.ok(output.bytes.length <= 1048576);

      assert.equal(
        output.sizeBytes,
        output.bytes.length
      );

      const metadata =
        await sharp(output.bytes).metadata();

      assert.equal(metadata.format, "webp");
      assert.equal(metadata.width, 1200);
      assert.equal(metadata.height, 675);

      assert.deepEqual(
        result.provenance.map(
          item => item.subjectName
        ),
        names.slice(0, count)
      );
    }
  );

  test(
    `Publish valid ${count}-photo manifest`,
    () => {
      assert.equal(
        isPublishableTriviaImage(
          manifest(count),
          question(count)
        ),
        true
      );
    }
  );

  test(
    `Read all ${count} photograph credits`,
    () => {
      const credit =
        readPublicImageAttribution(
          manifest(count),
          hostedUrl
        );

      assert.ok(credit);

      const credits = [
        credit,
        ...(credit.additionalCredits ?? []),
      ];

      assert.equal(credits.length, count);

      assert.deepEqual(
        credits.map(item => item.title),
        names.slice(0, count).map(
          name => name + " photograph"
        )
      );
    }
  );

  test(
    `Read approved ${count}-photo preview`,
    () => {
      const result =
        readApprovedTriviaImagePreview(
          manifest(count),
          hostedUrl,
          question(count),
          question(count)
        );

      assert.ok(result);
      assert.equal(
        result.previewImageUrl,
        hostedUrl
      );

      assert.ok(
        result.previewImageAttribution
      );
    }
  );
}

test("Reject missing selection", () => {
  neutral(
    validateTriviaImageSelection(
      undefined,
      question()
    )
  );
});

test("Reject unknown selection mode", () => {
  neutral(
    validateTriviaImageSelection(
      {
        mode: "UNKNOWN",
        subjects: [subject(0)],
      },
      question()
    )
  );
});

test("Reject subject absent from question", () => {
  neutral(
    validateTriviaImageSelection(
      selection(2),
      question(1)
    )
  );
});

test("Reject subject appearing in an option", () => {
  const q = question();
  q.optionB = names[0];

  neutral(
    validateTriviaImageSelection(
      selection(1),
      q
    )
  );
});

test("Reject duplicate subjects", () => {
  neutral(
    validateTriviaImageSelection(
      {
        mode: "COMPARISON",
        subjects: [subject(0), subject(0)],
      },
      question(2)
    )
  );
});

test("Reject mixed subject categories", () => {
  const value = selection(2);
  value.subjects[1].type = "TEAM";

  neutral(
    validateTriviaImageSelection(
      value,
      question(2)
    )
  );
});

test("Reject empty single selection", () => {
  neutral(
    validateTriviaImageSelection(
      { mode: "SINGLE", subjects: [] },
      question()
    )
  );
});

test("Reject five subjects", () => {
  neutral(
    validateTriviaImageSelection(
      {
        mode: "COMPARISON",
        subjects: [
          ...selection(4).subjects,
          { type: "PLAYER", name: "Test Player" },
        ],
      },
      question(4)
    )
  );
});

test("Reject invalid panel counts", () => {
  for (const count of [0, -1, 5, 1.5]) {
    assert.throws(
      () => getTriviaPhotoPanels(count)
    );
  }
});

test("Reject incomplete photo composition", async () => {
  await assert.rejects(
    composeTriviaPhotographs(
      selection(2),
      await photos(1)
    )
  );
});

test("Reject reversed photograph order", async () => {
  const values = await photos(2);

  await assert.rejects(
    composeTriviaPhotographs(
      selection(2),
      values.reverse()
    )
  );
});

test("Reject duplicate source URLs", async () => {
  const values = await photos(2);

  values[1].provenance.sourceUrl =
    values[0].provenance.sourceUrl;

  await assert.rejects(
    composeTriviaPhotographs(
      selection(2),
      values
    )
  );
});

test("Reject duplicate image URLs", async () => {
  const values = await photos(2);

  values[1].provenance.imageUrl =
    values[0].provenance.imageUrl;

  await assert.rejects(
    composeTriviaPhotographs(
      selection(2),
      values
    )
  );
});

test("Reject duplicate photograph bytes", async () => {
  const values = await photos(2);

  values[1].bytes = values[0].bytes;

  await assert.rejects(
    composeTriviaPhotographs(
      selection(2),
      values
    )
  );
});

test("Reject corrupt image bytes", async () => {
  const values = await photos(1);

  values[0].bytes =
    Buffer.from("not a photograph");

  await assert.rejects(
    composeTriviaPhotographs(
      selection(1),
      values
    )
  );
});

test("Reject incorrect image MIME type", async () => {
  const values = await photos(1);

  values[0].mimeType = "image/svg+xml";

  await assert.rejects(
    composeTriviaPhotographs(
      selection(1),
      values
    )
  );
});

test("Reject oversized raw photograph", async () => {
  const values = await photos(1);

  values[0].bytes =
    Buffer.alloc(11 * 1024 * 1024);

  await assert.rejects(
    composeTriviaPhotographs(
      selection(1),
      values
    )
  );
});

test("Respect disabled real images", async () => {
  realImagesEnabled = false;

  try {
    await assert.rejects(
      composeTriviaPhotographs(
        selection(1),
        await photos(1)
      )
    );
  } finally {
    realImagesEnabled = true;
  }
});

test("Detect correct answer in metadata", () => {
  assert.equal(
    hasAttributionAnswerClue(
      "Champions League photograph",
      question()
    ),
    true
  );
});

test("Detect incorrect option in metadata", () => {
  assert.equal(
    hasAttributionAnswerClue(
      "Asian Cup photograph",
      question()
    ),
    true
  );
});

test("Permit unrelated metadata", () => {
  assert.equal(
    hasAttributionAnswerClue(
      "Licensed sports photograph",
      question()
    ),
    false
  );
});

test("Reject incomplete publication", () => {
  assert.equal(
    isPublishableTriviaImage(
      manifest(1),
      question(2)
    ),
    false
  );
});

test("Reject incorrect publication order", () => {
  const image = manifest(2);
  image.provenance.reverse();

  assert.equal(
    isPublishableTriviaImage(
      image,
      question(2)
    ),
    false
  );
});

test("Reject unverified publication", () => {
  const image = manifest();
  image.verified = false;

  assert.equal(
    isPublishableTriviaImage(
      image,
      question()
    ),
    false
  );
});

test("Reject invalid photograph licence", () => {
  const image = manifest();

  image.provenance[0].license =
    "All rights reserved";

  assert.equal(
    readPublicImageAttribution(
      image,
      hostedUrl
    ),
    null
  );

  assert.equal(
    isPublishableTriviaImage(
      image,
      question()
    ),
    false
  );
});

test("Reject invalid licence URL", () => {
  const image = manifest();

  image.provenance[0].licenseUrl =
    "https://example.invalid/license";

  assert.equal(
    isPublishableTriviaImage(
      image,
      question()
    ),
    false
  );
});

test("Reject unsafe photograph source URL", () => {
  const image = manifest();

  image.provenance[0].sourceUrl =
    "https://example.invalid/photo.jpg";

  assert.equal(
    isPublishableTriviaImage(
      image,
      question()
    ),
    false
  );
});

test("Reject unsafe photograph download URL", () => {
  const image = manifest();

  image.provenance[0].imageUrl =
    "https://example.invalid/photo.jpg";

  assert.equal(
    isPublishableTriviaImage(
      image,
      question()
    ),
    false
  );
});

test("Reject answer clue in second photo credit", () => {
  const image = manifest(2);

  image.provenance[1].title =
    "Asian Cup photograph";

  assert.equal(
    isPublishableTriviaImage(
      image,
      question(2)
    ),
    false
  );

  assert.equal(
    readApprovedTriviaImagePreview(
      image,
      hostedUrl,
      question(2),
      question(2)
    ),
    null
  );
});

test("Reject encoded answer clue in image URL", () => {
  const image = manifest();

  image.provenance[0].imageUrl =
    "https://upload.wikimedia.org/" +
    "Champions%20League.jpg";

  assert.equal(
    isPublishableTriviaImage(
      image,
      question()
    ),
    false
  );
});

test("Retain legacy single-photo publication", () => {
  const image = manifest();
  image.provenance = image.provenance[0];

  const q = question();
  delete q.imageSelection;

  assert.equal(
    isPublishableTriviaImage(image, q),
    true
  );
});

test("Reject preview without explicit approval", () => {
  const image = manifest();
  delete image.previewSafe;

  assert.equal(
    readApprovedTriviaImagePreview(
      image,
      hostedUrl,
      question(),
      question()
    ),
    null
  );
});

test("Reject explicitly unsafe preview", () => {
  const image = manifest();
  image.previewSafe = false;

  assert.equal(
    readApprovedTriviaImagePreview(
      image,
      hostedUrl,
      question(),
      question()
    ),
    null
  );
});

test("Reject preview with mismatched image URL", () => {
  assert.equal(
    readApprovedTriviaImagePreview(
      manifest(),
      "https://example.invalid/photo.webp",
      question(),
      question()
    ),
    null
  );
});

test("Reject preview with invalid fingerprint", () => {
  const image = manifest();
  image.fingerprint = "invalid";

  assert.equal(
    readApprovedTriviaImagePreview(
      image,
      hostedUrl,
      question(),
      question()
    ),
    null
  );
});

test("Reject oversized preview", () => {
  const image = manifest();
  image.sizeBytes = 1048577;

  assert.equal(
    readApprovedTriviaImagePreview(
      image,
      hostedUrl,
      question(),
      question()
    ),
    null
  );
});

test("Allow approved internal illustration preview", () => {
  const image = manifest();

  image.sourceType = "INTERNAL_GRAPHIC";
  image.provenance = null;

  const result =
    readApprovedTriviaImagePreview(
      image,
      hostedUrl,
      question(),
      question()
    );

  assert.ok(result);

  assert.equal(
    result.previewImageAttribution,
    null
  );
});

test("Reject internal image with photograph provenance", () => {
  const image = manifest();
  image.sourceType = "INTERNAL_GRAPHIC";

  assert.equal(
    readApprovedTriviaImagePreview(
      image,
      hostedUrl,
      question(),
      question()
    ),
    null
  );
});

test("Respect real-image publication switch", () => {
  isolatedEnv
    .AI_TRIVIA_REAL_IMAGE_PUBLICATION_ENABLED =
      "false";

  try {
    assert.equal(
      isPublishableTriviaImage(
        manifest(),
        question()
      ),
      false
    );

    assert.equal(
      readApprovedTriviaImagePreview(
        manifest(),
        hostedUrl,
        question(),
        question()
      ),
      null
    );
  } finally {
    isolatedEnv
      .AI_TRIVIA_REAL_IMAGE_PUBLICATION_ENABLED =
        "true";
  }
});



// PREVIEW CONTENT SECURITY REGRESSIONS

test("Preview fingerprint is deterministic", () => {
  assert.equal(
    createTriviaPreviewFingerprint(question()),
    createTriviaPreviewFingerprint(question())
  );
});

test("Preview fingerprint is SHA-256", () => {
  assert.match(
    createTriviaPreviewFingerprint(question()),
    /^[0-9a-f]{64}$/
  );
});

for (const field of [
  "question",
  "optionA",
  "optionB",
  "optionC",
  "optionD",
  "correctOption",
]) {
  test(`Reject preview after editing ${field}`, () => {
    const original = question();

    const edited = {
      ...original,
      [field]: field === "correctOption"
        ? "B"
        : original[field] + " changed",
    };

    assert.notEqual(
      createTriviaPreviewFingerprint(original),
      createTriviaPreviewFingerprint(edited)
    );

    assert.equal(
      readApprovedTriviaImagePreview(
        manifest(),
        hostedUrl,
        edited,
        original
      ),
      null
    );
  });
}

test("Reject invalid correct option", () => {
  const original = {
    ...question(),
    correctOption: "E",
  };

  const image = manifest();

  image.previewQuestionFingerprint =
    createTriviaPreviewFingerprint(original);

  assert.equal(
    readApprovedTriviaImagePreview(
      image,
      hostedUrl,
      original,
      original
    ),
    null
  );
});

test("Reject missing original generated question", () => {
  assert.equal(
    readApprovedTriviaImagePreview(
      manifest(),
      hostedUrl,
      question()
    ),
    null
  );
});

test("Reject missing original sport", () => {
  const original = question();
  delete original.sport;

  assert.equal(
    readApprovedTriviaImagePreview(
      manifest(),
      hostedUrl,
      question(),
      original
    ),
    null
  );
});

test("Reject missing preview question fingerprint", () => {
  const image = manifest();

  delete image.previewQuestionFingerprint;

  assert.equal(
    readApprovedTriviaImagePreview(
      image,
      hostedUrl,
      question(),
      question()
    ),
    null
  );
});

test("Reject incorrect preview question fingerprint", () => {
  const image = manifest();

  image.previewQuestionFingerprint =
    "b".repeat(64);

  assert.equal(
    readApprovedTriviaImagePreview(
      image,
      hostedUrl,
      question(),
      question()
    ),
    null
  );
});

test("Reject preview copied from another question", () => {
  assert.equal(
    readApprovedTriviaImagePreview(
      manifest(2),
      hostedUrl,
      question(3),
      question(3)
    ),
    null
  );
});

test("Reject missing approved photograph selection", () => {
  const image = manifest();

  delete image.previewImageSelection;

  assert.equal(
    readApprovedTriviaImagePreview(
      image,
      hostedUrl,
      question(),
      question()
    ),
    null
  );
});

test("Reject changed approved photograph selection", () => {
  const image = manifest(2);

  image.previewImageSelection = selection(1);

  assert.equal(
    readApprovedTriviaImagePreview(
      image,
      hostedUrl,
      question(2),
      question(2)
    ),
    null
  );
});

test("Reject changed original photograph selection", () => {
  const original = question(2);

  original.imageSelection = selection(1);

  assert.equal(
    readApprovedTriviaImagePreview(
      manifest(2),
      hostedUrl,
      question(2),
      original
    ),
    null
  );
});

test("Reject incomplete comparison preview", () => {
  const image = manifest(3);

  image.provenance.pop();

  assert.equal(
    readApprovedTriviaImagePreview(
      image,
      hostedUrl,
      question(3),
      question(3)
    ),
    null
  );
});

test("Reject reversed comparison preview", () => {
  const image = manifest(3);

  image.provenance.reverse();

  assert.equal(
    readApprovedTriviaImagePreview(
      image,
      hostedUrl,
      question(3),
      question(3)
    ),
    null
  );
});

test("Reject modern single-photo object provenance", () => {
  const image = manifest();

  image.provenance = image.provenance[0];

  assert.equal(
    isPublishableTriviaImage(
      image,
      question()
    ),
    false
  );

  assert.equal(
    readApprovedTriviaImagePreview(
      image,
      hostedUrl,
      question(),
      question()
    ),
    null
  );
});

test("Reject invalid comparison photograph licence", () => {
  const image = manifest(2);

  image.provenance[1].license =
    "All rights reserved";

  assert.equal(
    readApprovedTriviaImagePreview(
      image,
      hostedUrl,
      question(2),
      question(2)
    ),
    null
  );
});

test("Reject incorrect comparison image host", () => {
  const image = manifest(2);

  image.provenance[1].imageUrl =
    "https://example.invalid/photo.jpg";

  assert.equal(
    readApprovedTriviaImagePreview(
      image,
      hostedUrl,
      question(2),
      question(2)
    ),
    null
  );
});

test("Reject full protected question in photo metadata", () => {
  const image = manifest();

  image.provenance[0].title =
    question().question;

  assert.equal(
    readApprovedTriviaImagePreview(
      image,
      hostedUrl,
      question(),
      question()
    ),
    null
  );
});

test("Reject edited internal illustration preview", () => {
  const image = manifest();

  image.sourceType = "INTERNAL_GRAPHIC";
  image.provenance = null;
  image.previewImageSelection = null;

  const edited = {
    ...question(),
    optionD: "Different competition",
  };

  assert.equal(
    readApprovedTriviaImagePreview(
      image,
      hostedUrl,
      edited,
      question()
    ),
    null
  );
});

test("Approved preview does not expose protected content", () => {
  const result =
    readApprovedTriviaImagePreview(
      manifest(),
      hostedUrl,
      question(),
      question()
    );

  assert.ok(result);

  assert.deepEqual(
    Object.keys(result).sort(),
    [
      "previewImageAttribution",
      "previewImageUrl",
    ]
  );

  assert.equal(
    Object.hasOwn(result, "correctOption"),
    false
  );

  assert.equal(
    Object.hasOwn(result, "previewQuestionFingerprint"),
    false
  );
});



// FINAL MANIFEST VALIDATION REGRESSIONS

for (const [field, value] of [
  ["width", undefined],
  ["width", 319],
  ["width", 1201],
  ["width", 1200.5],
  ["height", undefined],
  ["height", 179],
  ["height", 676],
  ["height", 675.5],
  ["generationModel", undefined],
  ["generationModel", ""],
  ["verificationModel", undefined],
  ["verificationModel", "   "],
]) {
  test(
    `Reject invalid manifest ${field}: ${String(value)}`,
    () => {
      const image = manifest();

      image[field] = value;

      assert.equal(
        readApprovedTriviaImagePreview(
          image,
          hostedUrl,
          question(),
          question()
        ),
        null
      );
    }
  );
}

test("Reject unsupported original sport", () => {
  const original = {
    ...question(),
    sport: "Unsupported Sport",
  };

  assert.equal(
    readApprovedTriviaImagePreview(
      manifest(),
      hostedUrl,
      question(),
      original
    ),
    null
  );
});

test("Reject empty question fields", () => {
  const original = {
    ...question(),
    optionA: "",
  };

  const image = manifest();

  image.previewQuestionFingerprint =
    createTriviaPreviewFingerprint(original);

  assert.equal(
    readApprovedTriviaImagePreview(
      image,
      hostedUrl,
      original,
      original
    ),
    null
  );
});

for (const sport of [
  "Basketball",
  "Cricket",
  "Tennis",
  "Rugby",
  "Volleyball",
]) {
  test(
    `Allow approved neutral preview for ${sport}`,
    () => {
      const original = {
        ...question(),
        sport,
        question: `Which rule applies in ${sport}?`,
        imageSelection: {
          mode: "GENERAL_SPORT",
          subjects: [],
        },
      };

      const image = manifest();

      image.sourceType = "INTERNAL_GRAPHIC";
      image.provenance = null;
      image.previewImageSelection = null;

      image.previewQuestionFingerprint =
        createTriviaPreviewFingerprint(original);

      const result =
        readApprovedTriviaImagePreview(
          image,
          hostedUrl,
          original,
          original
        );

      assert.ok(result);

      assert.equal(
        result.previewImageAttribution,
        null
      );
    }
  );
}



test("Reject canonical duplicate composition source", async () => {
  const values = await photos(2);

  values[1].provenance.sourceUrl =
    values[0].provenance.sourceUrl + "#details";

  await assert.rejects(
    composeTriviaPhotographs(selection(2), values),
    /DUPLICATE_TRIVIA_COMPOSITION_PHOTO/
  );
});

test("Reject canonical duplicate composition image", async () => {
  const values = await photos(2);

  values[1].provenance.imageUrl =
    values[0].provenance.imageUrl + "?size=800";

  await assert.rejects(
    composeTriviaPhotographs(selection(2), values),
    /DUPLICATE_TRIVIA_COMPOSITION_PHOTO/
  );
});

test("Reject original and thumbnail in same composition", async () => {
  const values = await photos(2);

  const base =
    "https://upload.wikimedia.org/wikipedia/commons/";

  values[0].provenance.imageUrl =
    base + "a/ab/Player.jpg";

  values[1].provenance.imageUrl =
    base + "thumb/a/ab/Player.jpg/800px-Player.jpg";

  await assert.rejects(
    composeTriviaPhotographs(selection(2), values),
    /DUPLICATE_TRIVIA_COMPOSITION_PHOTO/
  );
});

test("Reject canonical duplicate publication source", () => {
  const value = manifest(2);

  value.provenance[1].sourceUrl =
    value.provenance[0].sourceUrl + "#details";

  assert.equal(
    isPublishableTriviaImage(value, question(2)),
    false
  );
});

test("Reject canonical duplicate publication image", () => {
  const value = manifest(2);

  value.provenance[1].imageUrl =
    value.provenance[0].imageUrl + "?size=800";

  assert.equal(
    isPublishableTriviaImage(value, question(2)),
    false
  );
});

test("Reject duplicate canonical photograph credits", () => {
  const value = manifest(2);

  value.provenance[0].sourceUrl =
    "https://commons.wikimedia.org/wiki/File:Player_photo.jpg";

  value.provenance[1].sourceUrl =
    "https://commons.wikimedia.org/wiki/File:Player%20photo.jpg";

  assert.equal(
    readPublicImageAttribution(value, hostedUrl),
    null
  );
});

test("Reject canonical duplicate photograph preview", () => {
  const value = manifest(2);
  const original = question(2);

  value.provenance[1].imageUrl =
    value.provenance[0].imageUrl + "#duplicate";

  assert.equal(
    readApprovedTriviaImagePreview(
      value,
      hostedUrl,
      original,
      original
    ),
    null
  );
});


test("Reusable provenance accepts valid comparison", () => {
  const value = manifest(2);

  assert.equal(
    isValidTriviaPhotoProvenance(
      value.provenance,
      question(2)
    ),
    true
  );
});

for (const [label, value] of [
  ["null", null],
  ["undefined", undefined],
  ["string", "invalid"],
  ["number", 42],
  ["Boolean", true],
  ["empty object", {}],
  ["empty array", []],
  ["null photograph", [null]],
  ["nested array", [[]]],
  ["primitive photograph", ["invalid"]],
]) {
  test(`Reusable provenance rejects ${label}`, () => {
    assert.equal(
      isValidTriviaPhotoProvenance(
        value,
        question(1)
      ),
      false
    );
  });
}

for (const [label, value] of [
  ["missing MIME", undefined],
  ["null MIME", null],
  ["numeric MIME", 42],
  ["object MIME", {}],
  ["unsupported MIME", "image/svg+xml"],
]) {
  test(`Reusable provenance rejects ${label}`, () => {
    const valueManifest = manifest(1);

    valueManifest.provenance[0].mimeType =
      value;

    assert.equal(
      isValidTriviaPhotoProvenance(
        valueManifest.provenance,
        question(1)
      ),
      false
    );
  });
}

for (const [label, mutate] of [
  ["missing question", () => undefined],
  ["null question", () => null],
  ["empty question", () => ({})],
  ["missing option", q => ({
    ...q,
    optionA: undefined,
  })],
  ["numeric option", q => ({
    ...q,
    optionB: 123,
  })],
  ["blank option", q => ({
    ...q,
    optionC: "   ",
  })],
]) {
  test(`Reusable provenance rejects ${label}`, () => {
    const value = manifest(1);

    assert.equal(
      isValidTriviaPhotoProvenance(
        value.provenance,
        mutate(question(1))
      ),
      false
    );
  });
}
