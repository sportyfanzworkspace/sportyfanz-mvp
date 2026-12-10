const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const filename = path.resolve(
  __dirname,
  "../../src/lib/polls/ai/usage-controller.ts"
);

const compiled = ts.transpileModule(
  fs.readFileSync(filename, "utf8"),
  {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }
).outputText;

const moduleObject = { exports: {} };

const execute = vm.runInThisContext(
  "(function(require,module,exports){" +
    compiled +
    "\n})",
  { filename }
);

execute(
  id => {
    if (id === "server-only") return {};

    if (id === "@/lib/discovery/sync/database") {
      return {
        getDiscoveryPool() {
          throw new Error(
            "DATABASE_ACCESS_NOT_ALLOWED"
          );
        },
      };
    }

    if (id === "./config") {
      return {
        POLL_AUTOMATION_LIMITS: {
          totalPollsPerDay: 16,
          maxTextRequestsPerDay: 40,
          maxImageRequestsPerDay: 16,
        },
        isPollAutomationEnabled: () => true,
      };
    }

    return require(id);
  },
  moduleObject,
  moduleObject.exports
);

const {
  getPollReservationLimit: limit,
} = moduleObject.exports;

test("No completed polls preserves initial protection", () => {
  assert.equal(limit("TEXT", 40, "OPTIONAL", 0), 8);
});

test("One completed poll releases two protected slots", () => {
  assert.equal(limit("TEXT", 40, "OPTIONAL", 1), 10);
});

test("Four completed polls release eight protected slots", () => {
  assert.equal(limit("TEXT", 40, "OPTIONAL", 4), 16);
});

test("Eight completed polls retain sixteen protected slots", () => {
  assert.equal(limit("TEXT", 40, "OPTIONAL", 8), 24);
});

test("Twelve completed polls retain eight protected slots", () => {
  assert.equal(limit("TEXT", 40, "OPTIONAL", 12), 32);
});

test("Sixteen completed polls retain the hard limit", () => {
  assert.equal(limit("TEXT", 40, "OPTIONAL", 16), 40);
});

test("Reduced configured allowance remains protected", () => {
  assert.equal(limit("TEXT", 35, "OPTIONAL", 4), 11);
});

test("Low configured allowance cannot become negative", () => {
  assert.equal(limit("TEXT", 10, "OPTIONAL", 2), 0);
});

test("Essential requests retain full configured allowance", () => {
  assert.equal(limit("TEXT", 40, "ESSENTIAL", 8), 40);
});

test("Image requests remain independent", () => {
  assert.equal(limit("IMAGE", 16, "OPTIONAL", 8), 16);
});

test("Negative completion counts rejected", () => {
  assert.throws(
    () => limit("TEXT", 40, "OPTIONAL", -1),
    /INVALID_COMPLETED_CORE_POLLS/
  );
});

test("Excessive completion counts rejected", () => {
  assert.throws(
    () => limit("TEXT", 40, "OPTIONAL", 17),
    /INVALID_COMPLETED_CORE_POLLS/
  );
});

test("Fractional completion counts rejected", () => {
  assert.throws(
    () => limit("TEXT", 40, "OPTIONAL", 1.5),
    /INVALID_COMPLETED_CORE_POLLS/
  );
});

test("Missing completion count preserves legacy behaviour", () => {
  assert.equal(limit("TEXT", 40, "OPTIONAL"), 8);
});

test("Progressive threshold never exceeds configured limit", () => {
  for (let configured = 0; configured <= 40; configured++) {
    for (let completed = 0; completed <= 16; completed++) {
      const value = limit(
        "TEXT",
        configured,
        "OPTIONAL",
        completed
      );

      assert.ok(value >= 0);
      assert.ok(value <= configured);
    }
  }
});
