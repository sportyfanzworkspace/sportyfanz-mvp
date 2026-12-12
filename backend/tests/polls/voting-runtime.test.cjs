const assert = require("node:assert/strict");
const fs = require("node:fs");
const crypto = require("node:crypto");
const dotenv = require("dotenv");
const { Client } = require("pg");

const config = dotenv.parse(
  fs.readFileSync(".env.development.local")
);

const testUrl = config.TEST_DATABASE_URL;

assert.ok(testUrl);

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
  fs.readFileSync(
    ".prediction-test-runtime.json",
    "utf8"
  )
);

assert.equal(
  runtime.baseUrl,
  "http://127.0.0.1:3101"
);

assert.ok(runtime.authSecret.length >= 32);

const client = new Client({
  connectionString: testUrl,
  connectionTimeoutMillis: 10000,
  statement_timeout: 20000,
});

const marker =
  "poll-runtime-test-" + crypto.randomUUID();

const records = {
  users: [],
  polls: [],
};

let passed = 0;

function pass(message) {
  console.log(`PASS ${++passed}: ${message}`);
}

async function query(sql, values = []) {
  return client.query(sql, values);
}

async function createFan() {
  const result = await query(`
    INSERT INTO public.users (
      "email",
      "passwordHash",
      "emailVerified",
      "updatedAt"
    )
    VALUES ($1, $2, true, NOW())
    RETURNING "id"
  `, [
    `${marker}-${records.users.length}@example.invalid`,
    "TEST_ACCOUNT_NO_PASSWORD_LOGIN",
  ]);

  const id = result.rows[0].id;

  records.users.push(id);

  await query(`
    INSERT INTO public.fan_profiles (
      "userId",
      "currentPoints",
      "totalPoints",
      "updatedAt"
    )
    VALUES ($1, 100, 100, NOW())
  `, [id]);

  const { SignJWT } = await import("jose");

  process.env.DATABASE_URL = testUrl;

  const { createAuthenticationSession } = await import(
    "../../src/lib/authentication-session.ts"
  );

  const sessionId =
    await createAuthenticationSession("fan", id);

  const token = await new SignJWT({
    userId: id,
    kind: "fan",
    sessionId,
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(
      new TextEncoder().encode(
        runtime.authSecret
      )
    );

  return {
    id,
    cookie: `sportyfanz_session=${token}`,
  };
}

async function createPoll(
  suffix,
  { expired = false, manual = false } = {}
) {
  const result = await query(`
    INSERT INTO public.polls (
      "question",
      "status",
      "source",
      "category",
      "sport",
      "pointsReward",
      "startsAt",
      "endsAt",
      "publishedAt",
      "updatedAt"
    )
    VALUES (
      $1,
      'ACTIVE',
      $2,
      $3,
      'Football',
      $4,
      CASE WHEN $5::boolean
        THEN NOW() - INTERVAL '25 hours'
        ELSE NOW() - INTERVAL '1 minute'
      END,
      CASE WHEN $5::boolean
        THEN NOW() - INTERVAL '1 hour'
        ELSE NOW() + INTERVAL '1439 minutes'
      END,
      CASE WHEN $5::boolean
        THEN NOW() - INTERVAL '25 hours'
        ELSE NOW() - INTERVAL '1 minute'
      END,
      NOW()
    )
    RETURNING "id"
  `, [
    `${marker}-${suffix}: Which option do you prefer?`,
    manual ? "MANUAL" : "TEMPLATE",
    manual ? "GENERAL" : "SCHEDULED",
    manual ? 10 : 2,
    expired,
  ]);

  const id = result.rows[0].id;

  records.polls.push(id);

  const options = await query(`
    INSERT INTO public.poll_options (
      "pollId",
      "label"
    )
    VALUES
      ($1, 'Option A'),
      ($1, 'Option B')
    RETURNING "id"
  `, [id]);

  return {
    id,
    options: options.rows.map(row => row.id),
  };
}

async function browse(cookie = "") {
  const response = await fetch(
    `${runtime.baseUrl}/api/polls`,
    {
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
      },
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.timeout(120000),
    }
  );

  const body = await response.json();

  return {
    status: response.status,
    headers: response.headers,
    body,
  };
}

async function vote(
  pollId,
  optionId,
  cookie = "",
  origin = runtime.baseUrl
) {
  const response = await fetch(
    `${runtime.baseUrl}/api/polls/vote`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(origin ? { Origin: origin } : {}),
        ...(cookie ? { Cookie: cookie } : {}),
      },
      body: JSON.stringify({
        pollId,
        optionId,
      }),
      redirect: "manual",
      signal: AbortSignal.timeout(120000),
    }
  );

  return {
    status: response.status,
    body: await response.json(),
  };
}

function findPoll(result, id) {
  assert.equal(result.status, 200);
  assert.ok(Array.isArray(result.body.polls));

  const poll = result.body.polls.find(
    item => item.id === id
  );

  assert.ok(poll, `Poll ${id} not found`);

  return poll;
}

function guestCookie(result) {
  const cookies =
    result.headers.getSetCookie();

  const value = cookies.find(
    cookie => cookie.startsWith("sf_guest_poll=")
  );

  assert.ok(value, "Guest identity cookie missing");

  assert.match(value, /HttpOnly/i);
  assert.match(value, /SameSite=Lax/i);

  return value.split(";")[0];
}

async function verifyAccounting(
  fan,
  expectedVotes,
  expectedPoints
) {
  const profile = await query(`
    SELECT "currentPoints", "totalPoints"
    FROM public.fan_profiles
    WHERE "userId" = $1
  `, [fan.id]);

  assert.equal(
    profile.rows[0].currentPoints,
    100 + expectedPoints
  );

  assert.equal(
    profile.rows[0].totalPoints,
    100 + expectedPoints
  );

  const votes = await query(`
    SELECT "id"
    FROM public.poll_votes
    WHERE "userId" = $1
    ORDER BY "id"
  `, [fan.id]);

  assert.equal(
    votes.rowCount,
    expectedVotes
  );

  const ledger = await query(`
    SELECT
      "points",
      "referenceId",
      "referenceType",
      "balanceAfter"
    FROM public.point_transactions
    WHERE "userId" = $1
      AND "referenceType" = 'POLL_VOTE'
    ORDER BY "id"
  `, [fan.id]);

  assert.equal(
    ledger.rowCount,
    expectedVotes
  );

  assert.equal(
    ledger.rows.reduce(
      (sum, row) => sum + Number(row.points),
      0
    ),
    expectedPoints
  );

  assert.deepEqual(
    ledger.rows.map(
      row => Number(row.referenceId)
    ),
    votes.rows.map(
      row => Number(row.id)
    )
  );

  if (expectedVotes > 0) {
    assert.equal(
      ledger.rows.at(-1).balanceAfter,
      100 + expectedPoints
    );
  }
}

async function main() {
  await client.connect();

  console.log(
    "PASS: Isolated voting test database selected"
  );

  try {
    const poll = await createPoll("automatic");

    const manual = await createPoll(
      "manual",
      { manual: true }
    );

    const expired = await createPoll(
      "expired",
      { expired: true }
    );

    const concurrent = await createPoll(
      "concurrent"
    );

    const guestConcurrent = await createPoll(
      "guest-concurrent"
    );

    const fan = await createFan();
    const secondFan = await createFan();
    const transitionFan = await createFan();

    console.log("\n===== PUBLIC GUEST ACCESS =====");

    const initial = await browse();

    const guest = guestCookie(initial);

    const publicPoll = findPoll(
      initial,
      poll.id
    );

    assert.equal(publicPoll.isOpen, true);

    pass("Guest can browse active polls without authentication");

    assert.equal(publicPoll.pointsReward, null);
    assert.equal(initial.body.balance, null);
    assert.equal(initial.body.totalPoints, null);

    assert.equal(
      findPoll(initial, manual.id).pointsReward,
      null
    );

    pass("Guest cannot see automatic or manual poll rewards");

    assert.equal(publicPoll.totalVotes, 0);

    assert.ok(
      publicPoll.options.every(
        option =>
          option.votes === 0 &&
          option.percentage === 0
      )
    );

    pass("Voting percentages are visible before voting");

    assert.match(
      initial.headers.get("cache-control") || "",
      /no-store/i
    );

    pass("Public poll response prevents shared caching");

    console.log("\n===== GUEST VOTING SECURITY =====");

    const noIdentity = await vote(
      poll.id,
      poll.options[0]
    );

    assert.equal(noIdentity.status, 409);

    pass("Guest voting requires a valid guest identity");

    const badOrigin = await vote(
      poll.id,
      poll.options[0],
      guest,
      "https://untrusted.example.invalid"
    );

    assert.equal(badOrigin.status, 403);

    pass("Untrusted guest voting origin is rejected");

    const missingOrigin = await vote(
      poll.id,
      poll.options[0],
      guest,
      null
    );

    assert.equal(missingOrigin.status, 403);

    pass("Guest vote without origin is rejected");

    const invalidOption = await vote(
      poll.id,
      manual.options[0],
      guest
    );

    assert.equal(invalidOption.status, 400);

    pass("Option belonging to another poll is rejected");

    const guestExpired = await vote(
      expired.id,
      expired.options[0],
      guest
    );

    assert.equal(guestExpired.status, 400);

    pass("Guest cannot vote on expired poll");

    console.log("\n===== GUEST VOTING =====");

    const guestVote = await vote(
      poll.id,
      poll.options[0],
      guest
    );

    assert.equal(guestVote.status, 200);
    assert.equal(guestVote.body.success, true);
    assert.equal(guestVote.body.pointsEarned, 0);
    assert.equal(guestVote.body.balance, null);
    assert.equal(guestVote.body.totalPoints, null);
    assert.equal(guestVote.body.isGuestVote, true);

    pass("Guest can vote successfully without receiving Fan Points");

    const repeatedGuest = await vote(
      poll.id,
      poll.options[1],
      guest
    );

    assert.equal(repeatedGuest.status, 409);

    pass("Guest cannot vote twice on the same poll");

    const afterGuest = findPoll(
      await browse(guest),
      poll.id
    );

    assert.equal(afterGuest.totalVotes, 1);

    assert.equal(
      afterGuest.myVote.optionId,
      poll.options[0]
    );

    assert.equal(
      afterGuest.options.find(
        option => option.id === poll.options[0]
      ).percentage,
      100
    );

    pass("Guest vote persists and results reflect participation");

    const guestRows = await query(`
      SELECT "guestTokenHash"
      FROM public.guest_poll_votes
      WHERE "pollId" = $1
    `, [poll.id]);

    assert.equal(guestRows.rowCount, 1);

    const rawToken = guest.split("=")[1];

    const expectedHash = crypto
      .createHash("sha256")
      .update(rawToken)
      .digest("hex");

    assert.equal(
      guestRows.rows[0].guestTokenHash,
      expectedHash
    );

    assert.notEqual(
      guestRows.rows[0].guestTokenHash,
      rawToken
    );

    pass("Guest identity is stored as a hash, not a raw token");

    console.log("\n===== REGISTERED FAN VOTING =====");

    const authenticated = await browse(
      fan.cookie
    );

    assert.equal(
      findPoll(authenticated, poll.id).pointsReward,
      2
    );

    assert.equal(
      findPoll(authenticated, manual.id).pointsReward,
      10
    );

    pass("Logged-in fan can see automatic and manual poll rewards");

    const fanBadOrigin = await vote(
      poll.id,
      poll.options[1],
      fan.cookie,
      "https://untrusted.example.invalid"
    );

    assert.equal(fanBadOrigin.status, 403);

    pass("Registered voting also enforces trusted origin");

    const registeredVote = await vote(
      poll.id,
      poll.options[1],
      fan.cookie
    );

    assert.equal(registeredVote.status, 200);
    assert.equal(registeredVote.body.success, true);
    assert.equal(
      registeredVote.body.pointsEarned,
      2
    );

    await verifyAccounting(fan, 1, 2);

    pass("Registered automatic poll vote awards exactly 2 Fan Points");

    const repeatedFan = await vote(
      poll.id,
      poll.options[0],
      fan.cookie
    );

    assert.equal(repeatedFan.status, 409);

    await verifyAccounting(fan, 1, 2);

    pass("Repeated registered vote cannot award additional points");

    const combined = findPoll(
      await browse(fan.cookie),
      poll.id
    );

    assert.equal(combined.totalVotes, 2);

    assert.ok(
      combined.options.every(
        option =>
          option.votes === 1 &&
          option.percentage === 50
      )
    );

    assert.equal(
      combined.myVote.optionId,
      poll.options[1]
    );

    pass("Guest and registered votes produce combined 50/50 results");

    const manualVote = await vote(
      manual.id,
      manual.options[0],
      fan.cookie
    );

    assert.equal(manualVote.status, 200);
    assert.equal(manualVote.body.pointsEarned, 10);

    await verifyAccounting(fan, 2, 12);

    pass("Manual polls retain their configured reward");

    const registeredExpired = await vote(
      expired.id,
      expired.options[0],
      fan.cookie
    );

    assert.equal(registeredExpired.status, 400);

    await verifyAccounting(fan, 2, 12);

    pass("Expired poll cannot award registered fan points");

    console.log("\n===== CONCURRENT VOTING =====");

    const simultaneous = await Promise.all(
      Array.from(
        { length: 6 },
        () => vote(
          concurrent.id,
          concurrent.options[0],
          secondFan.cookie
        )
      )
    );

    assert.equal(
      simultaneous.filter(
        result => result.status === 200
      ).length,
      1
    );

    assert.equal(
      simultaneous.filter(
        result => result.status === 409
      ).length,
      5
    );

    await verifyAccounting(secondFan, 1, 2);

    pass("Six concurrent registered votes create one vote and one reward");

    const simultaneousGuest = await Promise.all(
      Array.from(
        { length: 6 },
        () => vote(
          guestConcurrent.id,
          guestConcurrent.options[0],
          guest
        )
      )
    );

    assert.equal(
      simultaneousGuest.filter(
        result => result.status === 200
      ).length,
      1
    );

    assert.equal(
      simultaneousGuest.filter(
        result => result.status === 409
      ).length,
      5
    );

    const guestCount = await query(`
      SELECT COUNT(*)::integer AS count
      FROM public.guest_poll_votes
      WHERE "pollId" = $1
    `, [guestConcurrent.id]);

    assert.equal(guestCount.rows[0].count, 1);

    pass("Six concurrent guest votes create exactly one vote");

    console.log("\n===== GUEST TO REGISTERED TRANSITION =====");

    const combinedCookie =
      `${transitionFan.cookie}; ${guest}`;

    const transitioned = findPoll(
      await browse(combinedCookie),
      poll.id
    );

    assert.equal(
      transitioned.myVote.optionId,
      poll.options[0]
    );

    assert.equal(
      transitioned.pointsReward,
      2
    );

    pass("Logged-in fan retains existing guest vote identity");

    const transitionVote = await vote(
      poll.id,
      poll.options[1],
      combinedCookie
    );

    assert.equal(transitionVote.status, 409);

    await verifyAccounting(
      transitionFan,
      0,
      0
    );

    pass("Guest-to-registered duplicate vote cannot earn retroactive points");

    const registeredPriority = findPoll(
      await browse(`${fan.cookie}; ${guest}`),
      poll.id
    );

    assert.equal(
      registeredPriority.myVote.optionId,
      poll.options[1]
    );

    pass("Registered vote takes precedence over guest vote identity");

    console.log("\n===== FINAL ACCOUNTING =====");

    await verifyAccounting(fan, 2, 12);
    await verifyAccounting(secondFan, 1, 2);
    await verifyAccounting(transitionFan, 0, 0);

    const final = findPoll(
      await browse(guest),
      poll.id
    );

    assert.equal(final.totalVotes, 2);
    assert.equal(final.pointsReward, null);

    pass("Final vote totals, reward ledger and guest redaction remain consistent");

  } finally {
    try {
      await query("BEGIN");

      await query(`
        DELETE FROM public.point_transactions
        WHERE "userId" = ANY($1::integer[])
      `, [records.users]);

      await query(`
        DELETE FROM public.poll_votes
        WHERE "pollId" = ANY($1::integer[])
      `, [records.polls]);

      await query(`
        DELETE FROM public.guest_poll_votes
        WHERE "pollId" = ANY($1::integer[])
      `, [records.polls]);

      await query(`
        DELETE FROM public.poll_options
        WHERE "pollId" = ANY($1::integer[])
      `, [records.polls]);

      await query(`
        DELETE FROM public.polls
        WHERE "id" = ANY($1::integer[])
      `, [records.polls]);

      await query(`
        DELETE FROM public.fan_profiles
        WHERE "userId" = ANY($1::integer[])
      `, [records.users]);

      await query(`
        DELETE FROM public.users
        WHERE "id" = ANY($1::integer[])
      `, [records.users]);

      await query("COMMIT");

      console.log(
        "PASS: Temporary voting test data removed"
      );

    } catch (error) {
      await query("ROLLBACK");
      throw error;

    } finally {
      await client.end();
    }
  }

  console.log(
    `\n===== ${passed} VOTING RUNTIME TESTS PASSED =====`
  );
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
