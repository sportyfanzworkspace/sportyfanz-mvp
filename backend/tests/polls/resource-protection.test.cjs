const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const directory = path.resolve(
  __dirname,
  "../../src/lib/polls/ai"
);

function loadModule(name, dependencies) {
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
      console,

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

function loadUsage(options = {}) {
  const state = {
    textRequests: options.textRequests ?? 0,
    imageRequests: options.imageRequests ?? 0,
    connections: 0,
    released: 0,
    committed: 0,
    rolledBack: 0,
    successRecords: 0,
    queries: [],
  };

  const settings = {
    enabled: options.settingsEnabled !== false,
    timezone: "Africa/Lagos",
    maxTextRequestsPerDay:
      options.textLimit ?? 40,
    maxImageRequestsPerDay:
      options.imageLimit ?? 16,
  };

  const client = {
    async query(sql, params = []) {
      const normalized = sql
        .replace(/\s+/g, " ")
        .trim();

      state.queries.push({
        sql: normalized,
        params,
      });

      if (normalized === "BEGIN") {
        return { rows: [] };
      }

      if (normalized === "COMMIT") {
        state.committed++;
        return { rows: [] };
      }

      if (normalized === "ROLLBACK") {
        state.rolledBack++;
        return { rows: [] };
      }

      if (
        normalized.includes(
          "FROM public.poll_automation_settings"
        )
      ) {
        assert.match(normalized, /FOR UPDATE/);

        return {
          rows: [settings],
          rowCount: 1,
        };
      }

      if (
        normalized.startsWith("SELECT to_char(")
      ) {
        return {
          rows: [
            { usageDate: "2026-12-10" },
          ],
        };
      }

      if (
        normalized.includes(
          "FROM public.poll_automation_publications"
        )
      ) {
        assert.match(
          normalized,
          /j\."status" = 'COMPLETED'/
        );

        assert.match(
          normalized,
          /j\."stage" = 'PUBLISHED'/
        );

        assert.match(
          normalized,
          /p\."publicationDate" = \$1/
        );

        assert.match(
          normalized,
          /j\."scheduleDate" = \$1/
        );

        assert.equal(
          params[0],
          "2026-12-10"
        );

        return {
          rows: [{
            completedCorePolls:
              options.completedCorePolls ?? 0,
          }],
          rowCount: 1,
        };
      }

      if (
        normalized.startsWith(
          "INSERT INTO public.poll_automation_usage"
        )
      ) {
        return { rows: [], rowCount: 1 };
      }

      if (
        normalized.includes(
          'AS "requestNumber"'
        ) &&
        normalized.startsWith(
          "UPDATE public.poll_automation_usage"
        )
      ) {
        const column = normalized.includes(
          'SET "textRequests"'
        )
          ? "textRequests"
          : "imageRequests";

        const limit = params[1];

        assert.match(
          normalized,
          /AND "(textRequests|imageRequests)" < \$2/
        );

        if (state[column] >= limit) {
          return { rows: [], rowCount: 0 };
        }

        state[column]++;

        return {
          rows: [
            {
              requestNumber: state[column],
            },
          ],
          rowCount: 1,
        };
      }

      if (
        normalized.includes(
          'AS "requestCount"'
        )
      ) {
        const count = normalized.includes(
          '"textRequests"'
        )
          ? state.textRequests
          : state.imageRequests;

        return {
          rows: [
            { requestCount: count },
          ],
          rowCount: 1,
        };
      }

      if (
        normalized.startsWith(
          "INSERT INTO public.poll_automation_request_successes"
        )
      ) {
        state.successRecords++;

        return {
          rows: [
            { requestNumber: params[2] },
          ],
          rowCount: 1,
        };
      }

      if (
        normalized.startsWith(
          "UPDATE public.poll_automation_usage"
        ) &&
        normalized.includes(
          "successfulTextRequests"
        )
      ) {
        return { rows: [], rowCount: 1 };
      }

      throw new Error(
        "Unexpected SQL: " + normalized
      );
    },

    release() {
      state.released++;
    },
  };

  const usage = loadModule(
    "usage-controller.ts",
    {
      "@/lib/discovery/sync/database": {
        getDiscoveryPool() {
          return {
            async connect() {
              state.connections++;
              return client;
            },
          };
        },
      },

      "./config": {
        POLL_AUTOMATION_LIMITS: {
          totalPollsPerDay: 16,
          maxTextRequestsPerDay: 40,
          maxImageRequestsPerDay: 16,
        },

        isPollAutomationEnabled:
          () => options.enabled !== false,
      },
    }
  );

  return { usage, state };
}

test("01: Essential reserve equals 32 requests", () => {
  const { usage } = loadUsage();

  assert.equal(
    usage.POLL_ESSENTIAL_TEXT_RESERVE,
    32
  );
});

test("02: Essential requests retain full allowance", () => {
  const { usage } = loadUsage();

  assert.equal(
    usage.getPollReservationLimit(
      "TEXT", 40, "ESSENTIAL"
    ),
    40
  );
});

test("03: Optional text threshold equals eight", () => {
  const { usage } = loadUsage();

  assert.equal(
    usage.getPollReservationLimit(
      "TEXT", 40, "OPTIONAL"
    ),
    8
  );
});

test("04: Reduced daily allowance protects essential requests", () => {
  const { usage } = loadUsage();

  assert.equal(
    usage.getPollReservationLimit(
      "TEXT", 35, "OPTIONAL"
    ),
    3
  );
});

test("05: Low daily allowance disables optional requests", () => {
  const { usage } = loadUsage();

  for (const limit of [0, 1, 16, 30, 32]) {
    assert.equal(
      usage.getPollReservationLimit(
        "TEXT", limit, "OPTIONAL"
      ),
      0
    );
  }
});

test("06: Image allowance remains independent", () => {
  const { usage } = loadUsage();

  for (
    const priority of ["ESSENTIAL", "OPTIONAL"]
  ) {
    assert.equal(
      usage.getPollReservationLimit(
        "IMAGE", 16, priority
      ),
      16
    );
  }
});

test("07: Invalid request priority rejected", () => {
  const { usage } = loadUsage();

  assert.throws(
    () => usage.getPollReservationLimit(
      "TEXT", 40, "UNKNOWN"
    ),
    /INVALID_REQUEST_PRIORITY/
  );
});

test("08: Existing callers default to essential", async () => {
  const { usage, state } = loadUsage({
    textRequests: 20,
  });

  const result =
    await usage.reservePollUsage("TEXT");

  assert.equal(result.requestNumber, 21);
  assert.equal(result.dailyLimit, 40);
  assert.equal(state.committed, 1);
  assert.equal(state.released, 1);
});

test("09: Optional request permitted below threshold", async () => {
  const { usage, state } = loadUsage({
    textRequests: 7,
  });

  const result = await usage.reservePollUsage(
    "TEXT", "OPTIONAL"
  );

  assert.equal(result.requestNumber, 8);
  assert.equal(state.textRequests, 8);
});

test("10: Optional request rejected at threshold", async () => {
  const { usage, state } = loadUsage({
    textRequests: 8,
  });

  await assert.rejects(
    usage.reservePollUsage(
      "TEXT", "OPTIONAL"
    ),
    /OPTIONAL_TEXT_BUDGET_UNAVAILABLE/
  );

  assert.equal(state.textRequests, 8);
  assert.equal(state.rolledBack, 1);
  assert.equal(state.released, 1);
});

test("11: Essential request permitted after optional rejection", async () => {
  const { usage, state } = loadUsage({
    textRequests: 8,
  });

  await assert.rejects(
    usage.reservePollUsage(
      "TEXT", "OPTIONAL"
    ),
    /OPTIONAL_TEXT_BUDGET_UNAVAILABLE/
  );

  const result = await usage.reservePollUsage(
    "TEXT", "ESSENTIAL"
  );

  assert.equal(result.requestNumber, 9);
  assert.equal(state.textRequests, 9);
});

test("12: Essential request can consume final daily slot", async () => {
  const { usage } = loadUsage({
    textRequests: 39,
  });

  const result = await usage.reservePollUsage(
    "TEXT", "ESSENTIAL"
  );

  assert.equal(result.requestNumber, 40);
});

test("13: Essential hard limit enforced", async () => {
  const { usage, state } = loadUsage({
    textRequests: 40,
  });

  await assert.rejects(
    usage.reservePollUsage("TEXT"),
    /DAILY_TEXT_LIMIT_REACHED/
  );

  assert.equal(state.textRequests, 40);
});

test("14: Reduced optional limit enforced", async () => {
  const { usage, state } = loadUsage({
    textLimit: 35,
    textRequests: 3,
  });

  await assert.rejects(
    usage.reservePollUsage(
      "TEXT", "OPTIONAL"
    ),
    /OPTIONAL_TEXT_BUDGET_UNAVAILABLE/
  );

  assert.equal(state.textRequests, 3);
});

test("15: Disabled automation prevents reservation", async () => {
  const { usage, state } = loadUsage({
    enabled: false,
  });

  await assert.rejects(
    usage.reservePollUsage("TEXT"),
    /AUTOMATION_DISABLED/
  );

  assert.equal(state.connections, 0);
});

test("16: Disabled database settings prevent reservation", async () => {
  const { usage, state } = loadUsage({
    settingsEnabled: false,
  });

  await assert.rejects(
    usage.reservePollUsage("TEXT"),
    /AUTOMATION_DISABLED/
  );

  assert.equal(state.rolledBack, 1);
  assert.equal(state.released, 1);
});

test("17: Invalid configured daily limit rejected", async () => {
  const { usage, state } = loadUsage({
    textLimit: 41,
  });

  await assert.rejects(
    usage.reservePollUsage("TEXT"),
    /INVALID_DAILY_LIMIT/
  );

  assert.equal(state.textRequests, 0);
});

test("18: Invalid priority rejected before database access", async () => {
  const { usage, state } = loadUsage();

  await assert.rejects(
    usage.reservePollUsage(
      "TEXT", "UNKNOWN"
    ),
    /INVALID_REQUEST_PRIORITY/
  );

  assert.equal(state.connections, 0);
});

test("19: Optional rejection prevents provider execution", async () => {
  const { usage, state } = loadUsage({
    textRequests: 8,
  });

  let providerCalls = 0;

  await assert.rejects(
    usage.withPollUsage(
      "TEXT",
      async () => {
        providerCalls++;
        return { totalTokens: 100 };
      },
      "OPTIONAL"
    ),
    /OPTIONAL_TEXT_BUDGET_UNAVAILABLE/
  );

  assert.equal(providerCalls, 0);
  assert.equal(state.textRequests, 8);
});

test("20: Successful optional request recorded", async () => {
  const { usage, state } = loadUsage({
    textRequests: 7,
  });

  let providerCalls = 0;

  const result = await usage.withPollUsage(
    "TEXT",
    async () => {
      providerCalls++;
      return { totalTokens: 100 };
    },
    "OPTIONAL"
  );

  assert.equal(result.totalTokens, 100);
  assert.equal(providerCalls, 1);
  assert.equal(state.textRequests, 8);
  assert.equal(state.successRecords, 1);
  assert.equal(state.committed, 2);
  assert.equal(state.released, 2);
});

test("21: Failed provider request remains charged", async () => {
  const { usage, state } = loadUsage({
    textRequests: 7,
  });

  await assert.rejects(
    usage.withPollUsage(
      "TEXT",
      async () => {
        throw new Error("TEST_PROVIDER_FAILURE");
      },
      "OPTIONAL"
    ),
    /TEST_PROVIDER_FAILURE/
  );

  assert.equal(state.textRequests, 8);
  assert.equal(state.successRecords, 0);
});

test("22: Image hard limit remains enforced", async () => {
  const { usage, state } = loadUsage({
    imageRequests: 16,
  });

  await assert.rejects(
    usage.reservePollUsage("IMAGE"),
    /DAILY_IMAGE_LIMIT_REACHED/
  );

  assert.equal(state.imageRequests, 16);
});
