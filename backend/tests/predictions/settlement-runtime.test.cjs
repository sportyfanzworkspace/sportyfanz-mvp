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
  "Prediction settlement and administrator safeguards",
  { timeout: 300000 },
  async t => {
    await client.connect();

    try {
      const sport = await query(
        `SELECT id FROM public.sports
         WHERE slug = 'football'
         AND "isActive" = true`
      );

      assert.equal(sport.rowCount, 1);

      const sportId = sport.rows[0].id;

      const home = await createTeam(sportId, "home");
      const away = await createTeam(sportId, "away");

      const finishedMatch = await createMatch(
        sportId, home, away
      );

      const cancelledMatch = await createMatch(
        sportId, home, away
      );

      const providerMatch = await createMatch(
        sportId, home, away, { pending: true }
      );

      const admin = await createAdmin();

      const correctFan = await createFan();
      const incorrectFan = await createFan();
      const cancelledFan = await createFan();
      const historicalFan = await createFan();

      for (const [fan, matchId, scores] of [
        [correctFan, finishedMatch, {}],
        [
          incorrectFan,
          finishedMatch,
          { homeScore: 0, awayScore: 3 },
        ],
        [cancelledFan, cancelledMatch, {}],
      ]) {
        const result = await submit(
          fan, matchId, scores
        );

        assert.equal(result.status, 200);
        assert.equal(result.body.predictionPoints, 5);
      }

      // Seed an isolated historical prediction carrying
      // the previous 50-point participation reward.
      const historical = await query(
        `INSERT INTO public.predictions
          (
            "userId", "matchId",
            "homeScore", "awayScore",
            "pointsAwarded", status
          )
         VALUES ($1, $2, 2, 1, 50, 'OPEN')
         RETURNING id`,
        [historicalFan.id, finishedMatch]
      );

      await query(
        `UPDATE public.fan_profiles
         SET "currentPoints" = 150,
             "totalPoints" = 150
         WHERE "userId" = $1`,
        [historicalFan.id]
      );

      await query(
        `INSERT INTO public.point_transactions
          (
            "userId", type, points,
            "referenceId", "referenceType",
            "balanceAfter"
          )
         VALUES ($1, 'PREDICTION', 50,
                 $2, 'PREDICTION', 150)`,
        [
          historicalFan.id,
          String(historical.rows[0].id),
        ]
      );

      const correctBefore =
        await snapshot(correctFan);

      const incorrectBefore =
        await snapshot(incorrectFan);

      const cancelledBefore =
        await snapshot(cancelledFan);

      const historicalBefore =
        await snapshot(historicalFan);

      console.log(
        "PASS: Settlement test fixtures prepared."
      );

      await t.test(
        "Fan session cannot authorize administrator settlement",
        async () => {
          const result = await updateMatch(
            correctFan,
            finishedMatch,
            { status: "FINISHED", homeScore: 2, awayScore: 1 }
          );

          assert.equal(result.status, 401);
        }
      );

      await t.test(
        "Revoked administrator session rejected",
        async () => {
          const revoked = await createAdmin({
            sessionVersion: 1,
          });

          const result = await updateMatch(
            revoked,
            finishedMatch,
            { status: "FINISHED", homeScore: 2, awayScore: 1 }
          );

          assert.equal(result.status, 401);
        }
      );

      await t.test(
        "Mandatory password change enforced",
        async () => {
          const restricted = await createAdmin({
            mustChangePassword: true,
          });

          const result = await updateMatch(
            restricted,
            finishedMatch,
            { status: "FINISHED", homeScore: 2, awayScore: 1 }
          );

          assert.equal(result.status, 403);
          assert.equal(
            result.body.code,
            "PASSWORD_CHANGE_REQUIRED"
          );
        }
      );

      await t.test(
        "Invalid staff role rejected",
        async () => {
          const restricted = await createAdmin({
            staffRole: "INVALID_TEST_ROLE",
          });

          const result = await updateMatch(
            restricted,
            finishedMatch,
            { status: "FINISHED", homeScore: 2, awayScore: 1 }
          );

          assert.equal(result.status, 403);
        }
      );

      await t.test(
        "Provider-controlled result cannot be overwritten",
        async () => {
          const result = await updateMatch(
            admin,
            providerMatch,
            { status: "FINISHED", homeScore: 2, awayScore: 1 }
          );

          assert.equal(result.status, 409);

          const match = await query(
            `SELECT status, "matchDataSource"
             FROM public.matches WHERE id = $1`,
            [providerMatch]
          );

          assert.equal(match.rows[0].status, "SCHEDULED");

          assert.equal(
            match.rows[0].matchDataSource,
            "API_FOOTBALL_IMPORT_PENDING"
          );
        }
      );

      await t.test(
        "Missing final score rejected",
        async () => {
          const result = await updateMatch(
            admin,
            finishedMatch,
            { status: "FINISHED" }
          );

          assert.equal(result.status, 400);
        }
      );

      await t.test(
        "Null final score rejected",
        async () => {
          const result = await updateMatch(
            admin,
            finishedMatch,
            {
              status: "FINISHED",
              homeScore: null,
              awayScore: 1,
            }
          );

          assert.equal(result.status, 400);
        }
      );

      await t.test(
        "Rejected operations leave predictions unchanged",
        async () => {
          assert.deepEqual(
            await snapshot(correctFan),
            correctBefore
          );

          assert.deepEqual(
            await snapshot(incorrectFan),
            incorrectBefore
          );

          assert.deepEqual(
            await snapshot(historicalFan),
            historicalBefore
          );
        }
      );

      await t.test(
        "Correct and incorrect predictions settled without additional points",
        async () => {
          const result = await updateMatch(
            admin,
            finishedMatch,
            {
              status: "FINISHED",
              homeScore: 2,
              awayScore: 1,
            }
          );

          assert.equal(result.status, 200);
          assert.equal(result.body.settledCount, 3);
          assert.equal(
            result.body.pointsAwardedAtSettlement,
            0
          );

          await verifySettlement(
            correctFan, correctBefore, "WON"
          );

          await verifySettlement(
            incorrectFan, incorrectBefore, "LOST"
          );
        }
      );

      await t.test(
        "Historical 50-point reward preserved",
        async () => {
          const after = await verifySettlement(
            historicalFan,
            historicalBefore,
            "WON"
          );

          assert.equal(
            after.profile.currentPoints,
            150
          );

          assert.equal(
            after.predictions[0].pointsAwarded,
            50
          );
        }
      );

      await t.test(
        "Repeated settlement cannot change results or rewards",
        async () => {
          const before = [
            await snapshot(correctFan),
            await snapshot(incorrectFan),
            await snapshot(historicalFan),
          ];

          const result = await updateMatch(
            admin,
            finishedMatch,
            {
              status: "FINISHED",
              homeScore: 0,
              awayScore: 0,
            }
          );

          assert.equal(result.status, 409);

          assert.deepEqual(
            [
            await snapshot(correctFan),
            await snapshot(incorrectFan),
            await snapshot(historicalFan),
          ],
            before
          );
        }
      );

      await t.test(
        "Cancelled prediction retains participation points",
        async () => {
          const result = await updateMatch(
            admin,
            cancelledMatch,
            { status: "CANCELLED" }
          );

          assert.equal(result.status, 200);
          assert.equal(result.body.cancelledCount, 1);

          assert.equal(
            result.body.pointsAwardedAtSettlement,
            0
          );

          await verifySettlement(
            cancelledFan,
            cancelledBefore,
            "CANCELLED"
          );
        }
      );

      await t.test(
        "Cancelled match cannot reopen or cancel twice",
        async () => {
          const before = await snapshot(cancelledFan);

          for (const status of [
            "SCHEDULED",
            "CANCELLED",
          ]) {
            const result = await updateMatch(
              admin,
              cancelledMatch,
              { status }
            );

            assert.equal(result.status, 409);
          }

          assert.deepEqual(
            await snapshot(cancelledFan),
            before
          );
        }
      );

      await t.test(
        "Terminal matches permanently close predictions",
        async () => {
          const matches = await query(
            `SELECT status, "predictionsClosedAt"
             FROM public.matches
             WHERE id = ANY($1::int[])`,
            [[finishedMatch, cancelledMatch]]
          );

          assert.equal(matches.rowCount, 2);

          for (const match of matches.rows) {
            assert.ok(match.predictionsClosedAt);

            assert.ok(
              ["FINISHED", "CANCELLED"].includes(
                match.status
              )
            );
          }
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
