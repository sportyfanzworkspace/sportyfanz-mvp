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

test("Legacy fingerprint remains byte-for-byte compatible", () => {
  const original = crypto
    .createHash("sha256")
    .update(JSON.stringify({
      version: 1,
      source: legacy.source,
      category: legacy.category,
      sport: legacy.sport,
      question: legacy.question,
      description: legacy.description,
      options: legacy.options,
      imagePrompt: legacy.imagePrompt,
      fixture: null,
      sources: [],
    }))
    .digest("hex");

  assert.equal(
    fingerprints.createPollVerificationFingerprint(
      legacy
    ),
    original
  );
});

test("Undefined image selection preserves legacy fingerprint", () => {
  assert.equal(
    fingerprints.createPollVerificationFingerprint({
      ...legacy,
      imageSelection: undefined,
    }),
    fingerprints.createPollVerificationFingerprint(
      legacy
    )
  );
});

test("Version 2 fingerprint differs from legacy", () => {
  assert.notEqual(
    fingerprints.createPollVerificationFingerprint(
      modern
    ),
    fingerprints.createPollVerificationFingerprint(
      legacy
    )
  );
});

test("Image selection changes verification fingerprint", () => {
  assert.notEqual(
    fingerprints.createPollVerificationFingerprint(
      modern
    ),
    fingerprints.createPollVerificationFingerprint({
      ...modern,
      imageSelection: {
        mode: "GENERAL_SPORT",
        subjects: [],
      },
    })
  );
});

test("Image selection does not change deduplication key", () => {
  assert.equal(
    fingerprints.createPollContentFingerprint(
      modern
    ),
    fingerprints.createPollContentFingerprint(
      legacy
    )
  );
});

test("Approved comparison permits both subjects", () => {
  const selection =
    policy.getVerifiedPollImageSelection(
      modern,
      verification(modern)
    );

  assert.equal(selection.mode, "COMPARISON");
  assert.equal(selection.subjects.length, 2);
});

test("Legacy jobs cannot use unapproved real photographs", () => {
  expectNeutral(legacy, verification(legacy));
});

test("Rejected editorial content cannot use photographs", () => {
  expectNeutral(
    modern,
    verification(modern, {
      verified: false,
    })
  );
});

test("Explicit subject rejection uses neutral fallback", () => {
  expectNeutral(
    modern,
    verification(modern, {
      verificationData: JSON.stringify({
        version: 2,
        imageSubjectsApproved: false,
      }),
    })
  );
});

test("Missing subject approval uses neutral fallback", () => {
  expectNeutral(
    modern,
    verification(modern, {
      verificationData: '{"version":2}',
    })
  );
});

test("Legacy verification cannot approve new subjects", () => {
  expectNeutral(
    modern,
    verification(modern, {
      verificationData: JSON.stringify({
        version: 1,
        imageSubjectsApproved: true,
      }),
    })
  );
});

test("Malformed verification record uses neutral fallback", () => {
  expectNeutral(
    modern,
    verification(modern, {
      verificationData: "{invalid",
    })
  );
});

test("Fingerprint mismatch prevents subject approval", () => {
  expectNeutral(
    modern,
    verification(modern, {
      contentFingerprint: "invalid",
    })
  );
});

test("Changing subjects invalidates prior approval", () => {
  const changed = {
    ...modern,
    imageSelection: {
      ...modern.imageSelection,
      subjects: [
        ...modern.imageSelection.subjects,
      ].reverse(),
    },
  };

  expectNeutral(changed, verification(modern));
});

test("Non-boolean approval is rejected", () => {
  expectNeutral(
    modern,
    verification(modern, {
      verificationData: JSON.stringify({
        version: 2,
        imageSubjectsApproved: "true",
      }),
    })
  );
});

test("Invented subject cannot bypass local validation", () => {
  const invalid = {
    ...modern,
    imageSelection: {
      mode: "COMPARISON",
      subjects: [
        modern.imageSelection.subjects[0],
        {
          type: "PLAYER",
          name: "Invented Player",
          sport: "Football",
        },
      ],
    },
  };

  expectNeutral(invalid, verification(invalid));
});

test("Incorrect verification method is rejected", () => {
  expectNeutral(
    modern,
    verification(modern, {
      verificationMethod: "UNKNOWN",
    })
  );
});

test("Rejection code prevents real photograph approval", () => {
  expectNeutral(
    modern,
    verification(modern, {
      rejectionCode: "POLL_REJECTED",
    })
  );
});
