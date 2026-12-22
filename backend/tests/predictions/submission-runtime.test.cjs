const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const crypto = require("node:crypto");
const dotenv = require("dotenv");
const { Client } = require("pg");

const config = dotenv.parse(
  fs.readFileSync(".env.development.local")
);

const testUrl = config.TEST_DATABASE_URL;

assert.ok(testUrl, "Missing test database URL");

const parsed = new URL(testUrl);

assert.equal(
  parsed.hostname,
  "ep-calm-forest-b4w5tvz1.c-6.us-east-2.aws.neon.tech"
);

assert.equal(
  decodeURIComponent(parsed.pathname),
  "/sportyfanzdb"
);

assert.equal(
  parsed.searchParams.get("sslmode"),
  "verify-full"
);

const runtime = JSON.parse(
  fs.readFileSync(".prediction-test-runtime.json", "utf8")
);

assert.equal(
  runtime.baseUrl,
  "http://127.0.0.1:3101"
);

assert.ok(runtime.authSecret.length >= 32);

const marker =
  "prediction-test-" + crypto.randomUUID();

const client = new Client({
  connectionString: testUrl,
  connectionTimeoutMillis: 10000,
  statement_timeout: 20000,
});

const records = {
  users: [],
  teams: [],
  matches: [],
};

const wait = ms =>
  new Promise(resolve => setTimeout(resolve, ms));

async function query(sql, values = []) {
  return client.query(sql, values);
}

async function createFan() {
  const result = await query(
    `INSERT INTO public.users
      ("email", "passwordHash", "emailVerified", "updatedAt")
     VALUES ($1, $2, true, NOW())
     RETURNING id`,
    [
      `${marker}-${records.users.length}@example.invalid`,
      "TEST_ACCOUNT_NO_PASSWORD_LOGIN",
    ]
  );

  const id = result.rows[0].id;
  records.users.push(id);

  await query(
    `INSERT INTO public.fan_profiles
      ("userId", "currentPoints", "totalPoints", "updatedAt")
     VALUES ($1, 100, 100, NOW())`,
    [id]
  );

  const { SignJWT } = await import("jose");

  const token = await new SignJWT({ userId: id })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("30m")
    .sign(
      new TextEncoder().encode(runtime.authSecret)
    );

  return {
    id,
    cookie: `sportyfanz_session=${token}`,
  };
}

async function createTeam(sportId, suffix) {
  const result = await query(
    `INSERT INTO public.teams
      ("sportId", "name", "slug", "updatedAt")
     VALUES ($1, $2, $3, NOW())
     RETURNING id`,
    [
      sportId,
      `${marker}-${suffix}`,
      `${marker}-${suffix}`,
    ]
  );

  const id = result.rows[0].id;
  records.teams.push(id);

  return id;
}

async function createMatch(
  sportId,
  homeTeamId,
  awayTeamId,
  options = {}
) {
  const scheduledAt = new Date(
    Date.now() + 24 * 60 * 60 * 1000
  ).toISOString();

  const deadline = options.expired
    ? new Date(Date.now() - 60000).toISOString()
    : scheduledAt;

  const result = await query(
    `INSERT INTO public.matches
      (
        "sportId",
        "homeTeamId",
        "awayTeamId",
        "competition",
        "scheduledAt",
        "predictionClosesAt",
        "predictionsClosedAt",
        "matchDataSource",
        "updatedAt"
      )
     VALUES (
       $1, $2, $3, $4, $5, $6, $7, $8, NOW()
     )
     RETURNING id`,
    [
      sportId,
      homeTeamId,
      awayTeamId,
      marker,
      scheduledAt,
      deadline,
      options.closed
        ? new Date().toISOString()
        : null,
      options.pending
        ? "API_FOOTBALL_IMPORT_PENDING"
        : "MANUAL",
    ]
  );

  const id = result.rows[0].id;
  records.matches.push(id);

  return id;
}

async function submit(fan, matchId, scores = {}) {
  const response = await fetch(
    `${runtime.baseUrl}/api/predictions`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: runtime.baseUrl,
        Cookie: fan.cookie,
      },
      body: JSON.stringify({
        matchId,
        homeScore: 2,
        awayScore: 1,
        ...scores,
      }),
      redirect: "manual",
      signal: AbortSignal.timeout(120000),
    }
  );

  const body = await response.json();

  return {
    status: response.status,
    retryAfter: response.headers.get("Retry-After"),
    body,
  };
}

async function verifyAccounting(
  fan,
  expectedPredictions
) {
  const profile = await query(
    `SELECT "currentPoints", "totalPoints"
     FROM public.fan_profiles
     WHERE "userId" = $1`,
    [fan.id]
  );

  const predictions = await query(
    `SELECT id, "pointsAwarded", status
     FROM public.predictions
     WHERE "userId" = $1
     ORDER BY id`,
    [fan.id]
  );

  const ledger = await query(
    `SELECT points, "referenceId",
            "referenceType", "balanceAfter"
     FROM public.point_transactions
     WHERE "userId" = $1
     AND type = 'PREDICTION'
     ORDER BY id`,
    [fan.id]
  );

  const expectedBalance =
    100 + expectedPredictions * 5;

  assert.equal(
    profile.rows[0].currentPoints,
    expectedBalance
  );

  assert.equal(
    profile.rows[0].totalPoints,
    expectedBalance
  );

  assert.equal(
    predictions.rowCount,
    expectedPredictions
  );

  assert.equal(
    ledger.rowCount,
    expectedPredictions
  );

  for (let i = 0; i < expectedPredictions; i++) {
    assert.equal(
      predictions.rows[i].pointsAwarded,
      5
    );

    assert.equal(ledger.rows[i].points, 5);

    assert.equal(
      ledger.rows[i].referenceId,
      String(predictions.rows[i].id)
    );

    assert.equal(
      ledger.rows[i].referenceType,
      "PREDICTION"
    );

    assert.equal(
      ledger.rows[i].balanceAfter,
      100 + (i + 1) * 5
    );
  }
}

async function cleanup() {
  await query("BEGIN");

  try {
    await query(
      `DELETE FROM public.notifications
       WHERE "userId" = ANY($1::int[])`,
      [records.users]
    );

    await query(
      `DELETE FROM public.point_transactions
       WHERE "userId" = ANY($1::int[])`,
      [records.users]
    );

    await query(
      `DELETE FROM public.predictions
       WHERE "userId" = ANY($1::int[])`,
      [records.users]
    );

    for (const id of records.users) {
      const key = crypto
        .createHmac("sha256", runtime.authSecret)
        .update(`prediction-cooldown:${id}`)
        .digest("hex");

      await query(
        `DELETE FROM public.fanroom_rate_limits
         WHERE "senderKey" = $1`,
        [key]
      );
    }

    await query(
      `DELETE FROM public.fan_profiles
       WHERE "userId" = ANY($1::int[])`,
      [records.users]
    );

    await query(
      `DELETE FROM public.users
       WHERE id = ANY($1::int[])`,
      [records.users]
    );

    await query(
      `DELETE FROM public.matches
       WHERE id = ANY($1::int[])
       AND competition = $2`,
      [records.matches, marker]
    );

    await query(
      `DELETE FROM public.teams
       WHERE id = ANY($1::int[])`,
      [records.teams]
    );

    await query("COMMIT");

    console.log("PASS: Temporary test records cleaned up.");
  } catch (error) {
    await query("ROLLBACK");
    throw error;
  }
}

test(
  "Prediction submission runtime safeguards",
  { timeout: 300000 },
  async t => {
    await client.connect();

    try {
      const sport = await query(
        `SELECT id FROM public.sports
         WHERE slug = 'football'
         AND "isActive" = true`
      );

      assert.equal(
        sport.rowCount,
        1,
        "Active football sport required"
      );

      const sportId = sport.rows[0].id;

      const home = await createTeam(sportId, "home");
      const away = await createTeam(sportId, "away");

      const open = await createMatch(
        sportId, home, away
      );

      const closed = await createMatch(
        sportId, home, away, { closed: true }
      );

      const expired = await createMatch(
        sportId, home, away, { expired: true }
      );

      const pending = await createMatch(
        sportId, home, away, { pending: true }
      );

      const fan = await createFan();

      console.log("PASS: Temporary test fixtures created.");

      await t.test("Immediate 5 Fan Points reward", async () => {
        const result = await submit(fan, open);

        assert.equal(result.status, 200);
        assert.equal(result.body.success, true);
        assert.equal(result.body.predictionPoints, 5);
        assert.equal(result.body.challengeBonus, 0);
        assert.equal(result.body.balance, 105);

        await verifyAccounting(fan, 1);
      });

      await t.test("Submission cooldown", async () => {
        // Use a fresh fan and concurrent requests to
        // avoid relying on response timing.
        const cooldownFan = await createFan();

        const results = await Promise.all([
          submit(cooldownFan, open),
          submit(cooldownFan, open),
          submit(cooldownFan, open),
        ]);

        assert.equal(
          results.filter(r => r.status === 200).length,
          1
        );

        assert.ok(
          results.every(r =>
            [200, 409, 429].includes(r.status)
          )
        );

        for (const result of results) {
          if (result.status === 429) {
            assert.equal(
              result.body.code,
              "PREDICTION_RATE_LIMITED"
            );

            assert.ok(Number(result.retryAfter) > 0);
          }
        }

        await verifyAccounting(cooldownFan, 1);
      });

      await t.test("Duplicate submission after cooldown", async () => {
        await wait(3200);

        const result = await submit(fan, open);

        assert.equal(result.status, 409);
        assert.equal(result.body.alreadySubmitted, true);
        assert.equal(result.body.predictionPoints, 0);

        await verifyAccounting(fan, 1);
      });

      await t.test("Concurrent duplicate protection", async () => {
        const concurrentFan = await createFan();

        const results = await Promise.all(
          Array.from(
            { length: 8 },
            () => submit(concurrentFan, open)
          )
        );

        assert.equal(
          results.filter(r => r.status === 200).length,
          1
        );

        assert.ok(
          results.every(r =>
            [200, 409, 429].includes(r.status)
          )
        );

        await verifyAccounting(concurrentFan, 1);
      });

      for (const scenario of [
        {
          name: "Closed match rejected",
          matchId: closed,
          scores: {},
        },
        {
          name: "Expired deadline rejected",
          matchId: expired,
          scores: {},
        },
        {
          name: "Pending provider fixture rejected",
          matchId: pending,
          scores: {},
        },
        {
          name: "Negative score rejected",
          matchId: open,
          scores: { homeScore: -1 },
        },
        {
          name: "Excessive football score rejected",
          matchId: open,
          scores: { homeScore: 21 },
        },
        {
          name: "Fractional score rejected",
          matchId: open,
          scores: { homeScore: 1.5 },
        },
        {
          name: "String score rejected",
          matchId: open,
          scores: { homeScore: "2" },
        },
      ]) {
        await t.test(scenario.name, async () => {
          const invalidFan = await createFan();

          const result = await submit(
            invalidFan,
            scenario.matchId,
            scenario.scores
          );

          assert.equal(result.status, 400);

          await verifyAccounting(invalidFan, 0);
        });
      }

    } finally {
      try {
        await cleanup();
      } finally {
        await client.end();
      }
    }
  }
);
