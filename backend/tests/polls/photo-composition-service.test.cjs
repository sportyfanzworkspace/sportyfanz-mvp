const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const sharp = require("sharp");
const crypto = require("node:crypto");

const filename = path.resolve(
  __dirname,
  "../../src/lib/polls/ai/photo-composition-service.ts"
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

const config = {
  width: 1200,
  height: 900,
  targetBytes: 1024 * 1024,
  maxBytes: 2 * 1024 * 1024,
};

const isolatedModule = { exports: {} };

vm.runInNewContext(
  compiled,
  {
    module: isolatedModule,
    exports: isolatedModule.exports,
    Buffer,

    require(name) {
      if (name === "server-only") return {};
      if (name === "sharp") return sharp;
      if (name === "node:crypto") return crypto;

      if (name === "./config") {
        return {
          POLL_IMAGE_CONFIG: config,
        };
      }

      if (name === "./image-subject-service") {
        return {
          pollImageSubjectKey(subject) {
            return [
              subject.type,
              subject.name
                .normalize("NFKD")
                .replace(/\p{M}/gu, "")
                .toLowerCase()
                .replace(/[^\p{L}\p{N}]+/gu, " ")
                .trim(),
            ].join(":");
          },
        };
      }

      throw new Error(
        "Unexpected dependency: " + name
      );
    },
  },
  { filename }
);

const {
  getPollPhotoPanels,
  composePollPhotographs,
} = isolatedModule.exports;

const names = [
  "Lionel Messi",
  "Cristiano Ronaldo",
  "Neymar",
  "Kylian Mbappe",
];

const colors = [
  "#e02020",
  "#20e020",
  "#2020e0",
  "#e0e020",
];

function makeSubject(index) {
  return {
    type: "PLAYER",
    name: names[index],
    sport: "Football",
  };
}

function makeSelection(count) {
  return {
    mode: count === 1
      ? "SINGLE"
      : "COMPARISON",

    subjects: Array.from(
      { length: count },
      (_, index) => makeSubject(index)
    ),
  };
}

async function makePhoto(
  index,
  width = 800,
  height = 600
) {
  const subject = makeSubject(index);

  const bytes = await sharp({
    create: {
      width,
      height,
      channels: 3,
      background: colors[index],
    },
  }).jpeg().toBuffer();

  return {
    subject,
    bytes,
    mimeType: "image/jpeg",

    provenance: {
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

      title: "Test photograph " + index,
      author: "Test photographer " + index,
      license: "CC BY 4.0",

      licenseUrl:
        "https://creativecommons.org/licenses/by/4.0/",

      attribution: "Test attribution " + index,
      mimeType: "image/jpeg",
    },
  };
}

async function makePhotos(count) {
  return Promise.all(
    Array.from(
      { length: count },
      (_, index) => makePhoto(index)
    )
  );
}

async function verifyOutput(result, count) {
  assert.equal(result.source, "REAL_IMAGE");
  assert.equal(result.model, "wikimedia-commons");

  assert.equal(
    result.mode,
    count === 1 ? "SINGLE" : "COMPARISON"
  );

  assert.equal(result.provenance.length, count);

  const image = result.processed;

  assert.equal(image.width, 1200);
  assert.equal(image.height, 900);
  assert.equal(image.mimeType, "image/webp");
  assert.equal(image.sizeBytes, image.bytes.length);

  assert.ok(image.sizeBytes > 0);
  assert.ok(image.sizeBytes <= config.targetBytes);

  const metadata = await sharp(
    image.bytes
  ).metadata();

  assert.equal(metadata.format, "webp");
  assert.equal(metadata.width, 1200);
  assert.equal(metadata.height, 900);
}

async function readPixel(bytes, x, y) {
  const result = await sharp(bytes)
    .extract({
      left: x,
      top: y,
      width: 1,
      height: 1,
    })
    .removeAlpha()
    .raw()
    .toBuffer();

  return Array.from(result);
}

function assertColor(actual, expected) {
  for (let index = 0; index < 3; index++) {
    assert.ok(
      Math.abs(
        actual[index] - expected[index]
      ) <= 20,
      "Unexpected panel colour: " +
      actual.join(",")
    );
  }
}

test("01: Single photograph layout", () => {
  const panels = getPollPhotoPanels(1);

  assert.equal(panels.length, 1);
  assert.equal(panels[0].width, 1200);
  assert.equal(panels[0].height, 900);
  assert.equal(panels[0].left, 0);
  assert.equal(panels[0].top, 0);
});

test("02: Two equal comparison panels", () => {
  const panels = getPollPhotoPanels(2);

  assert.equal(panels.length, 2);

  assert.ok(
    panels.every(
      p => p.width === 600 &&
           p.height === 900
    )
  );

  assert.equal(panels[1].left, 600);
});

test("03: Three equal comparison panels", () => {
  const panels = getPollPhotoPanels(3);

  assert.equal(panels.length, 3);

  assert.ok(
    panels.every(
      p => p.width === 400 &&
           p.height === 900
    )
  );

  assert.equal(panels[2].left, 800);
});

test("04: Four equal grid panels", () => {
  const panels = getPollPhotoPanels(4);

  assert.equal(panels.length, 4);

  assert.ok(
    panels.every(
      p => p.width === 600 &&
           p.height === 450
    )
  );

  assert.equal(panels[3].left, 600);
  assert.equal(panels[3].top, 450);
});

test("05: Invalid panel counts rejected", () => {
  for (const count of [0, -1, 5, 2.5, NaN]) {
    assert.throws(
      () => getPollPhotoPanels(count),
      /INVALID_POLL_PHOTO_COUNT/
    );
  }
});

test("06: Single photograph produces valid WebP", async () => {
  const result = await composePollPhotographs(
    makeSelection(1),
    await makePhotos(1)
  );

  await verifyOutput(result, 1);
});

test("07: Two photographs composed correctly", async () => {
  const result = await composePollPhotographs(
    makeSelection(2),
    await makePhotos(2)
  );

  await verifyOutput(result, 2);

  assertColor(
    await readPixel(
      result.processed.bytes, 300, 450
    ),
    [224, 32, 32]
  );

  assertColor(
    await readPixel(
      result.processed.bytes, 900, 450
    ),
    [32, 224, 32]
  );
});

test("08: Three photographs composed correctly", async () => {
  const result = await composePollPhotographs(
    makeSelection(3),
    await makePhotos(3)
  );

  await verifyOutput(result, 3);

  const expected = [
    [224, 32, 32],
    [32, 224, 32],
    [32, 32, 224],
  ];

  for (let index = 0; index < 3; index++) {
    assertColor(
      await readPixel(
        result.processed.bytes,
        index * 400 + 200,
        450
      ),
      expected[index]
    );
  }
});

test("09: Four photographs composed correctly", async () => {
  const result = await composePollPhotographs(
    makeSelection(4),
    await makePhotos(4)
  );

  await verifyOutput(result, 4);

  const expected = [
    [224, 32, 32],
    [32, 224, 32],
    [32, 32, 224],
    [224, 224, 32],
  ];

  for (let index = 0; index < 4; index++) {
    assertColor(
      await readPixel(
        result.processed.bytes,
        (index % 2) * 600 + 300,
        Math.floor(index / 2) * 450 + 225
      ),
      expected[index]
    );
  }
});

test("10: Individual photograph credits preserved", async () => {
  const photos = await makePhotos(4);

  const result = await composePollPhotographs(
    makeSelection(4),
    photos
  );

  for (let index = 0; index < 4; index++) {
    const original = photos[index].provenance;
    const returned = result.provenance[index];

    for (const key of Object.keys(original)) {
      assert.equal(
        returned[key],
        original[key]
      );
    }

    assert.notEqual(returned, original);
  }
});

test("11: Missing competitor rejected", async () => {
  await assert.rejects(
    composePollPhotographs(
      makeSelection(3),
      await makePhotos(2)
    ),
    /INCOMPLETE_POLL_PHOTO_SELECTION/
  );
});

test("12: Incorrect subject order rejected", async () => {
  const photos = await makePhotos(2);

  await assert.rejects(
    composePollPhotographs(
      makeSelection(2),
      photos.reverse()
    ),
    /POLL_PHOTO_SUBJECT_MISMATCH/
  );
});

test("13: Incorrect provenance rejected", async () => {
  const photos = await makePhotos(2);

  photos[1].provenance.subjectName =
    "Unrelated player";

  await assert.rejects(
    composePollPhotographs(
      makeSelection(2),
      photos
    ),
    /POLL_PHOTO_SUBJECT_MISMATCH/
  );
});

test("14: Duplicate source URL rejected", async () => {
  const photos = await makePhotos(2);

  photos[1].provenance.sourceUrl =
    photos[0].provenance.sourceUrl;

  await assert.rejects(
    composePollPhotographs(
      makeSelection(2),
      photos
    ),
    /DUPLICATE_POLL_COMPOSITION_PHOTO/
  );
});

test("15: Duplicate download URL rejected", async () => {
  const photos = await makePhotos(2);

  photos[1].provenance.imageUrl =
    photos[0].provenance.imageUrl;

  await assert.rejects(
    composePollPhotographs(
      makeSelection(2),
      photos
    ),
    /DUPLICATE_POLL_COMPOSITION_PHOTO/
  );
});

test("16: Identical photograph bytes rejected", async () => {
  const photos = await makePhotos(2);

  photos[1].bytes =
    Buffer.from(photos[0].bytes);

  await assert.rejects(
    composePollPhotographs(
      makeSelection(2),
      photos
    ),
    /DUPLICATE_POLL_COMPOSITION_PHOTO/
  );
});

test("17: Unsupported MIME rejected", async () => {
  const photos = await makePhotos(1);

  photos[0].mimeType = "image/svg+xml";

  await assert.rejects(
    composePollPhotographs(
      makeSelection(1),
      photos
    ),
    /INVALID_POLL_COMPOSITION_PHOTO/
  );
});

test("18: Corrupt photograph rejected", async () => {
  const photos = await makePhotos(1);

  photos[0].bytes =
    Buffer.from("invalid photograph");

  await assert.rejects(
    composePollPhotographs(
      makeSelection(1),
      photos
    )
  );
});

test("19: General sport selection cannot compose photos", async () => {
  await assert.rejects(
    composePollPhotographs(
      {
        mode: "GENERAL_SPORT",
        subjects: [],
      },
      []
    ),
    /INCOMPLETE_POLL_PHOTO_SELECTION/
  );
});

test("20: Mixed aspect ratios preserve complete panels", async () => {
  const photos = [
    await makePhoto(0, 800, 1200),
    await makePhoto(1, 1200, 600),
  ];

  const result = await composePollPhotographs(
    makeSelection(2),
    photos
  );

  await verifyOutput(result, 2);

  assertColor(
    await readPixel(
      result.processed.bytes, 300, 450
    ),
    [224, 32, 32]
  );

  assertColor(
    await readPixel(
      result.processed.bytes, 900, 450
    ),
    [32, 224, 32]
  );

  // The wide photograph should have padding
  // above its preserved image area.
  assertColor(
    await readPixel(
      result.processed.bytes, 900, 100
    ),
    [16, 42, 67]
  );
});
