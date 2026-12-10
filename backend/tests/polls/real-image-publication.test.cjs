const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");
const ts = require("typescript");

const root = path.resolve(
  __dirname,
  "../../src/lib/polls/ai"
);

const cache = new Map();

function load(name) {
  const filename = path.join(root, name + ".ts");

  if (cache.has(filename)) {
    return cache.get(filename).exports;
  }

  const source = fs.readFileSync(filename, "utf8");

  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;

  const module = { exports: {} };

  cache.set(filename, module);

  const execute = vm.runInThisContext(
    "(function(require,module,exports){" +
      compiled +
      "\n})",
    { filename }
  );

  execute(
    id => {
      if (id === "server-only") return {};

      if (id === "./real-image-config") {
        return {
          isPollRealImageEnabled:
            () => realImagesEnabled,
        };
      }
      if (id.startsWith("./")) {
        return load(id.slice(2));
      }
      return require(id);
    },
    module,
    module.exports
  );

  return module.exports;
}

const fingerprints = load("content-fingerprint");
const policy = load("verified-subject-policy");
const subjects = load("image-subject-service");

const legacy = {
  source: "AI",
  category: "SCHEDULED",
  sport: "Football",
  question:
    "Who has had the greater impact on football?",
  description: "Compare two football personalities.",
  options: [
    "Lionel Messi",
    "Cristiano Ronaldo",
  ],
  imagePrompt: "Neutral football illustration",
  sources: [],
};

const proposed = {
  mode: "COMPARISON",
  subjects: [
    {
      type: "PLAYER",
      name: "Lionel Messi",
    },
    {
      type: "PLAYER",
      name: "Cristiano Ronaldo",
    },
  ],
};

const modern = {
  ...legacy,
  imageSelection:
    subjects.validatePollImageSelection(
      proposed,
      legacy
    ),
};

function verification(content, overrides = {}) {
  return {
    verified: true,
    contentFingerprint:
      fingerprints.createPollVerificationFingerprint(
        content
      ),
    verificationMethod:
      "POLL_AI_EDITORIAL_VERIFICATION_V1",
    verificationData: JSON.stringify({
      version: 2,
      imageSubjectsApproved: true,
    }),
    ...overrides,
  };
}

function expectNeutral(content, record) {
  assert.equal(
    policy.getVerifiedPollImageSelection(
      content,
      record
    ).mode,
    "GENERAL_SPORT"
  );
}



let realImagesEnabled = true;

const {
  assertRealPollImagePublication: publish,
} = load("real-image-publication-policy");

function fixture() {
  const provenance =
    modern.imageSelection.subjects.map(
      (subject, index) => ({
        sourceType: "REAL_IMAGE",
        provider: "WIKIMEDIA_COMMONS",
        subjectName: subject.name,
        subjectType: subject.type,
        title: `${subject.name} photograph`,
        author: `Test Photographer ${index}`,
        license: "CC BY 4.0",
        licenseUrl:
          "https://creativecommons.org/licenses/by/4.0/",
        sourceUrl:
          `https://commons.wikimedia.org/wiki/File:Test${index}.jpg`,
        imageUrl:
          `https://upload.wikimedia.org/wikipedia/commons/a/ab/Test${index}.jpg`,
        attribution: "Synthetic test credit",
        mimeType: "image/jpeg",
      })
    );

  const imageAttribution =
    provenance.map(photo => [
      photo.title,
      `Author: ${photo.author}`,
      `Licence: ${photo.license}`,
      photo.licenseUrl,
      `Source: ${photo.sourceUrl}`,
    ].join(" | ")).join("\n") +
    "\nResized and formatted for SportyFanz.";

  return {
    source: "REAL_IMAGE",
    imageUrl:
      "https://www.sportyfanz.com/uploads/sportyfanz/polls/12345678-1234-1234-1234-123456789abc.webp",
    imageAttribution,
    width: 1200,
    height: 900,
    bytes: 50000,
    verified: true,
    realImageEvidence: {
      source: "REAL_IMAGE",
      model: "wikimedia-commons",
      mode: "COMPARISON",
      selection: modern.imageSelection,
      provenance,
      visualVerification: {
        verified: true,
        verificationModel: "gemini-3.1-flash-lite",
        verifiedAt: new Date().toISOString(),
      },
    },
  };
}

test("Valid licensed comparison passes publication policy", () => {
  assert.doesNotThrow(() =>
    publish(fixture(), modern, verification(modern))
  );
});

test("Disabled real images cannot publish", () => {
  realImagesEnabled = false;

  try {
    assert.throws(() =>
      publish(fixture(), modern, verification(modern)),
      /REAL_IMAGE_PUBLICATION_DISABLED/
    );
  } finally {
    realImagesEnabled = true;
  }
});

test("Existing internal illustration remains compatible", () => {
  assert.doesNotThrow(() =>
    publish(
      { source: "INTERNAL_GRAPHIC" },
      legacy,
      verification(legacy)
    )
  );
});

test("Existing generative illustration remains compatible", () => {
  assert.doesNotThrow(() =>
    publish(
      { source: "GENERATIVE_IMAGE" },
      legacy,
      verification(legacy)
    )
  );
});

test("Illustrations cannot carry real photograph evidence", () => {
  const image = fixture();
  image.source = "INTERNAL_GRAPHIC";

  assert.throws(() =>
    publish(image, modern, verification(modern)),
    /UNEXPECTED_REAL_IMAGE_EVIDENCE/
  );
});

const invalidCases = [
  [
    "Missing photograph evidence",
    image => delete image.realImageEvidence,
  ],
  [
    "Incomplete comparison",
    image => image.realImageEvidence.provenance.pop(),
  ],
  [
    "Incorrect comparison mode",
    image => image.realImageEvidence.mode = "SINGLE",
  ],
  [
    "Unverified photograph",
    image =>
      image.realImageEvidence.visualVerification.verified = false,
  ],
  [
    "Incorrect verification model",
    image =>
      image.realImageEvidence.visualVerification.verificationModel = "invalid",
  ],
  [
    "Invalid verification date",
    image =>
      image.realImageEvidence.visualVerification.verifiedAt = "invalid",
  ],
  [
    "Missing photographer",
    image =>
      image.realImageEvidence.provenance[0].author = "",
  ],
  [
    "Incorrect subject",
    image =>
      image.realImageEvidence.provenance[0].subjectName = "Unknown",
  ],
  [
    "Unsupported licence",
    image =>
      image.realImageEvidence.provenance[0].license = "Unknown",
  ],
  [
    "Incorrect licence URL",
    image =>
      image.realImageEvidence.provenance[0].licenseUrl = "https://example.com",
  ],
  [
    "Untrusted source host",
    image =>
      image.realImageEvidence.provenance[0].sourceUrl = "https://example.com",
  ],
  [
    "Untrusted image host",
    image =>
      image.realImageEvidence.provenance[0].imageUrl = "https://example.com",
  ],
  [
    "Duplicate source photographs",
    image =>
      image.realImageEvidence.provenance[1].sourceUrl =
        image.realImageEvidence.provenance[0].sourceUrl,
  ],
  [
    "Duplicate image URLs",
    image =>
      image.realImageEvidence.provenance[1].imageUrl =
        image.realImageEvidence.provenance[0].imageUrl,
  ],
  [
    "Unsupported MIME type",
    image =>
      image.realImageEvidence.provenance[0].mimeType = "image/gif",
  ],
  [
    "Missing attribution",
    image => delete image.imageAttribution,
  ],
  [
    "Altered attribution",
    image => image.imageAttribution = "Incorrect credits",
  ],
];

for (const [name, mutate] of invalidCases) {
  test(name + " rejected", () => {
    const image = fixture();
    mutate(image);

    assert.throws(() =>
      publish(image, modern, verification(modern)),
      /INVALID_REAL_IMAGE_PUBLICATION/
    );
  });
}

test("Legacy verification cannot authorise real photographs", () => {
  assert.throws(() =>
    publish(fixture(), legacy, verification(legacy)),
    /INVALID_REAL_IMAGE_PUBLICATION_EVIDENCE/
  );
});

test("Rejected subjects cannot authorise real photographs", () => {
  assert.throws(() =>
    publish(
      fixture(),
      modern,
      verification(modern, {
        verificationData: JSON.stringify({
          version: 2,
          imageSubjectsApproved: false,
        }),
      })
    ),
    /INVALID_REAL_IMAGE_PUBLICATION_EVIDENCE/
  );
});

test("Changed content invalidates photograph approval", () => {
  assert.throws(() =>
    publish(
      fixture(),
      {
        ...modern,
        description: "Changed after verification",
      },
      verification(modern)
    ),
    /INVALID_REAL_IMAGE_PUBLICATION_EVIDENCE/
  );
});
