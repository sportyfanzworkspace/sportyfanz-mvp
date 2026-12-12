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
  admins: [],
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

    await query(
      `DELETE FROM public.admin_users
       WHERE id = ANY($1::int[])`,
      [records.admins]
    );

    await query("COMMIT");

    console.log("PASS: Temporary test records cleaned up.");
  } catch (error) {
    await query("ROLLBACK");
    throw error;
  }
}


async function createAdmin(options = {}) {
  const identity =
    `${marker}-admin-${records.admins.length}`;

  const result = await query(
    `INSERT INTO public.admin_users
      (
        "email",
        "username",
        "name",
        "passwordHash",
        "mustChangePassword",
        "staffRole",
        "sessionVersion",
        "updatedAt"
      )
     VALUES ($1, $2, $3, $4, $5, $6, 0, NOW())
     RETURNING id`,
    [
      `${identity}@example.invalid`,
      identity,
      "Temporary Test Administrator",
      "TEST_ACCOUNT_NO_PASSWORD_LOGIN",
      options.mustChangePassword ?? false,
      options.staffRole ?? "SUPER_ADMIN",
    ]
  );

  const id = result.rows[0].id;

  records.admins.push(id);

  const { SignJWT } = await import("jose");

  const token = await new SignJWT({
    adminUserId: id,
    sessionVersion: options.sessionVersion ?? 0,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("30m")
    .sign(
      new TextEncoder().encode(runtime.authSecret)
    );

  return {
    id,
    cookie: `sportyfanz_admin_session=${token}`,
  };
}

async function updateMatch(admin, matchId, body) {
  const response = await fetch(
    `${runtime.baseUrl}/api/admin/predictions/${matchId}`,
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Origin: runtime.baseUrl,
        Cookie: admin.cookie,
      },
      body: JSON.stringify(body),
      redirect: "manual",
      signal: AbortSignal.timeout(120000),
    }
  );

  return {
    status: response.status,
    body: await response.json(),
  };
}

async function snapshot(fan) {
  const profile = await query(
    `SELECT "currentPoints", "totalPoints",
            "progressionPoints", "challengesCompleted",
            "fanLevel"
     FROM public.fan_profiles
     WHERE "userId" = $1`,
    [fan.id]
  );

  const ledger = await query(
    `SELECT *
     FROM public.point_transactions
     WHERE "userId" = $1
     ORDER BY id`,
    [fan.id]
  );

  const predictions = await query(
    `SELECT id, "matchId", status,
            "pointsAwarded", "resolvedAt"
     FROM public.predictions
     WHERE "userId" = $1
     ORDER BY id`,
    [fan.id]
  );

  const notifications = await query(
    `SELECT id, title, message
     FROM public.notifications
     WHERE "userId" = $1
     ORDER BY id`,
    [fan.id]
  );

  return {
    profile: profile.rows[0],
    ledger: ledger.rows,
    predictions: predictions.rows,
    notifications: notifications.rows,
  };
}

async function verifySettlement(
  fan,
  before,
  expectedStatus
) {
  const after = await snapshot(fan);

  assert.deepEqual(
    after.profile,
    before.profile,
    "Settlement changed the fan balance or progression"
  );

  assert.deepEqual(
    after.ledger,
    before.ledger,
    "Settlement changed the points ledger"
  );

  assert.equal(
    after.predictions.length,
    before.predictions.length
  );

  assert.equal(
    after.predictions[0].status,
    expectedStatus
  );

  assert.equal(
    after.predictions[0].pointsAwarded,
    before.predictions[0].pointsAwarded
  );

  assert.ok(after.predictions[0].resolvedAt);

  assert.equal(
    after.notifications.length,
    before.notifications.length + 1
  );

  return after;
}

test(
  "Final prediction access and rate-limit safeguards",
  { timeout: 180000 },
  async t => {
    await client.connect();

    try {
      const sports = await query(
        `SELECT id FROM public.sports
         WHERE slug = 'football'
           AND "isActive" = true`
      );

      assert.equal(sports.rows.length, 1);

      const sportId = sports.rows[0].id;

      const home = await createTeam(
        sportId, "security-home"
      );

      const away = await createTeam(
        sportId, "security-away"
      );

      const matchId = await createMatch(
        sportId, home, away
      );

      const fan = await createFan();

      const initial = await submit(
        fan, matchId
      );

      assert.equal(initial.status, 200);

      const before = await snapshot(fan);

      for (const staffRole of [
        "SUPPORT",
        "CONTENT_MODERATION",
      ]) {
        await t.test(
          `${staffRole} cannot settle predictions`,
          async () => {
            const admin = await createAdmin({
              staffRole,
            });

            const result = await updateMatch(
              admin,
              matchId,
              {
                status: "FINISHED",
                homeScore: 2,
                awayScore: 1,
              }
            );

            assert.equal(result.status, 403);

            assert.equal(
              result.body.code,
              "INSUFFICIENT_PERMISSIONS"
            );

            assert.deepEqual(
              await snapshot(fan),
              before
            );

            const match = await query(
              `SELECT status FROM public.matches
               WHERE id = $1`,
              [matchId]
            );

            assert.equal(
              match.rows[0].status,
              "SCHEDULED"
            );
          }
        );
      }

      await t.test(
        "Active cooldown returns HTTP 429",
        async () => {
          const rateFan = await createFan();

          const first = await submit(
            rateFan, matchId
          );

          assert.equal(first.status, 200);

          const second = await submit(
            rateFan, matchId
          );

          assert.equal(second.status, 429);

          assert.equal(
            second.body.code,
            "PREDICTION_RATE_LIMITED"
          );

          assert.ok(
            Number(second.retryAfter) >= 1
          );

          await verifyAccounting(rateFan, 1);
        }
      );

    } finally {
      try {
        await cleanup();
      } finally {
        await client.end();
      }
    }
  }
);
