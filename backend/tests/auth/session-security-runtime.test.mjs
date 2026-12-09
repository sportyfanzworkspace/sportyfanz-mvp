import assert from "node:assert/strict";
import pg from "pg";

import {
  createAuthenticationSession,
  validateAuthenticationSession,
  revokeAuthenticationSession,
} from "../../src/lib/authentication-session.ts";

const database = new URL(process.env.DATABASE_URL);

assert.equal(
  database.hostname,
  "ep-calm-forest-b4w5tvz1.c-6.us-east-2.aws.neon.tech"
);

assert.equal(database.pathname, "/sportyfanzdb");

for (const key of [
  "AI_TRIVIA_ENABLED",
  "AI_POLLS_ENABLED",
  "DISCOVERY_WORKER_ENABLED",
  "PREDICTION_AUTOMATION_ENABLED",
]) {
  assert.equal(process.env[key], "false");
}

console.log("PASS: Disposable database verified");
console.log("PASS: Production database excluded");

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 2,
});

const createdSessions = [];
let passed = 0;

function pass(message) {
  passed++;
  console.log(`PASS ${passed}: ${message}`);
}

async function create(kind, accountId, sessionVersion) {
  const sessionId = await createAuthenticationSession(
    kind,
    accountId
  );

  createdSessions.push(sessionId);

  return {
    kind,
    accountId,
    sessionId,
    sessionVersion,
  };
}

async function snapshot(identity) {
  const result = await pool.query(
    `SELECT *
     FROM public.authentication_sessions
     WHERE id = $1`,
    [identity.sessionId]
  );

  assert.equal(result.rowCount, 1);

  return result.rows[0];
}

try {
  const fanResult = await pool.query(`
    SELECT id
    FROM public.users
    WHERE status = 'ACTIVE'
    ORDER BY id
    LIMIT 1
  `);

  const adminResult = await pool.query(`
    SELECT id, "sessionVersion"
    FROM public.admin_users
    WHERE status = 'ACTIVE'
      AND role = 'ADMIN'
    ORDER BY id
    LIMIT 1
  `);

  assert.equal(fanResult.rowCount, 1);
  assert.equal(adminResult.rowCount, 1);

  const fanId = fanResult.rows[0].id;
  const admin = adminResult.rows[0];

  console.log("PASS: Disposable test accounts available");

  console.log("\n===== SESSION CREATION =====");

  const fan = await create("fan", fanId);

  const staff = await create(
    "admin",
    admin.id,
    admin.sessionVersion
  );

  const fanRow = await snapshot(fan);
  const staffRow = await snapshot(staff);

  assert.equal(fanRow.userId, fanId);
  assert.equal(fanRow.adminUserId, null);

  pass("Fan session ownership");

  assert.equal(staffRow.adminUserId, admin.id);
  assert.equal(staffRow.userId, null);

  pass("Administrator session ownership");

  for (const row of [fanRow, staffRow]) {
    assert.equal(
      row.idleExpiresAt - row.createdAt,
      600000
    );

    assert.equal(
      row.expiresAt - row.createdAt,
      604800000
    );
  }

  pass("Ten-minute inactivity deadline");
  pass("Seven-day maximum session lifetime");

  assert.notEqual(fan.sessionId, staff.sessionId);

  pass("Independent fan and administrator sessions");

  console.log("\n===== SESSION VALIDATION =====");

  assert.ok(await validateAuthenticationSession(fan));

  pass("Valid fan session accepted");

  assert.ok(await validateAuthenticationSession(staff));

  pass("Valid administrator session accepted");

  assert.equal(
    await validateAuthenticationSession({
      ...fan,
      accountId: fanId + 1000000,
    }),
    null
  );

  pass("Incorrect session owner rejected");

  assert.equal(
    await validateAuthenticationSession({
      ...fan,
      kind: "admin",
      accountId: admin.id,
      sessionVersion: admin.sessionVersion,
    }),
    null
  );

  pass("Fan session cannot authenticate as administrator");

  assert.equal(
    await validateAuthenticationSession({
      ...staff,
      sessionVersion: admin.sessionVersion + 1,
    }),
    null
  );

  pass("Invalid staff session version rejected");

  console.log("\n===== ACTIVITY AND BACKGROUND POLLING =====");

  const beforePolling = await snapshot(fan);

  for (let i = 0; i < 3; i++) {
    assert.ok(await validateAuthenticationSession(fan));
  }

  const afterPolling = await snapshot(fan);

  assert.equal(
    +afterPolling.idleExpiresAt,
    +beforePolling.idleExpiresAt
  );

  assert.equal(
    +afterPolling.lastActivityAt,
    +beforePolling.lastActivityAt
  );

  pass("Background validation does not renew inactivity");

  await new Promise(resolve => setTimeout(resolve, 100));

  assert.ok(
    await validateAuthenticationSession(fan, true)
  );

  const afterActivity = await snapshot(fan);

  assert.ok(
    afterActivity.idleExpiresAt >
    beforePolling.idleExpiresAt
  );

  pass("Fan activity extends inactivity deadline");

  assert.equal(
    +afterActivity.expiresAt,
    +beforePolling.expiresAt
  );

  pass("Activity cannot extend absolute lifetime");

  const staffAfterFanActivity = await snapshot(staff);

  assert.equal(
    +staffAfterFanActivity.idleExpiresAt,
    +staffRow.idleExpiresAt
  );

  pass("Fan activity does not renew administrator session");

  assert.ok(
    await validateAuthenticationSession(staff, true)
  );

  const fanAfterStaffActivity = await snapshot(fan);

  assert.equal(
    +fanAfterStaffActivity.idleExpiresAt,
    +afterActivity.idleExpiresAt
  );

  pass("Administrator activity does not renew fan session");

  console.log("\n===== CONCURRENT ACTIVITY =====");

  const concurrent = await Promise.all([
    validateAuthenticationSession(fan, true),
    validateAuthenticationSession(fan, true),
    validateAuthenticationSession(fan, true),
  ]);

  assert.ok(concurrent.every(Boolean));

  const concurrentRow = await snapshot(fan);

  assert.ok(
    concurrentRow.idleExpiresAt <=
    concurrentRow.expiresAt
  );

  assert.ok(
    concurrentRow.idleExpiresAt -
    concurrentRow.lastActivityAt <= 600000
  );

  pass("Concurrent activity preserves session deadlines");

  console.log("\n===== INACTIVITY EXPIRATION =====");

  const expired = await create("fan", fanId);

  await pool.query(`
    UPDATE public.authentication_sessions
    SET
      "createdAt" = NOW() - INTERVAL '20 minutes',
      "lastActivityAt" = NOW() - INTERVAL '20 minutes',
      "idleExpiresAt" = NOW() - INTERVAL '10 minutes',
      "expiresAt" = NOW() - INTERVAL '20 minutes'
                    + INTERVAL '168 hours'
    WHERE id = $1
  `, [expired.sessionId]);

  assert.equal(
    await validateAuthenticationSession(expired),
    null
  );

  pass("Inactive fan session rejected");

  assert.equal(
    await validateAuthenticationSession(expired, true),
    null
  );

  pass("Expired fan session cannot be renewed");

  const expiredAdmin = await create(
    "admin",
    admin.id,
    admin.sessionVersion
  );

  await pool.query(`
    UPDATE public.authentication_sessions
    SET
      "createdAt" = NOW() - INTERVAL '20 minutes',
      "lastActivityAt" = NOW() - INTERVAL '20 minutes',
      "idleExpiresAt" = NOW() - INTERVAL '10 minutes',
      "expiresAt" = NOW() - INTERVAL '20 minutes'
                    + INTERVAL '168 hours'
    WHERE id = $1
  `, [expiredAdmin.sessionId]);

  assert.equal(
    await validateAuthenticationSession(expiredAdmin),
    null
  );

  pass("Inactive administrator session rejected");

  assert.equal(
    await validateAuthenticationSession(expiredAdmin, true),
    null
  );

  pass("Expired administrator session cannot be renewed");

  console.log("\n===== ABSOLUTE SESSION EXPIRATION =====");

  const absolute = await create("fan", fanId);

  await pool.query(`
    UPDATE public.authentication_sessions
    SET
      "createdAt" = NOW() - INTERVAL '169 hours',
      "lastActivityAt" = NOW() - INTERVAL '65 minutes',
      "idleExpiresAt" = NOW() - INTERVAL '60 minutes',
      "expiresAt" = NOW() - INTERVAL '60 minutes'
    WHERE id = $1
  `, [absolute.sessionId]);

  assert.equal(
    await validateAuthenticationSession(absolute),
    null
  );

  pass("Absolute session expiration enforced");

  assert.equal(
    await validateAuthenticationSession(absolute, true),
    null
  );

  pass("Absolute expiration cannot be extended");

  console.log("\n===== SESSION REVOCATION =====");

  await revokeAuthenticationSession(fan);

  assert.ok((await snapshot(fan)).revokedAt);

  pass("Fan session revoked");

  assert.equal(
    await validateAuthenticationSession(fan),
    null
  );

  pass("Revoked fan session rejected");

  assert.equal(
    await validateAuthenticationSession(fan, true),
    null
  );

  pass("Revoked fan session cannot be renewed");

  assert.ok(await validateAuthenticationSession(staff));

  pass("Fan logout does not invalidate administrator");

  await revokeAuthenticationSession(staff);

  assert.ok((await snapshot(staff)).revokedAt);

  pass("Administrator session revoked");

  assert.equal(
    await validateAuthenticationSession(staff),
    null
  );

  pass("Revoked administrator session rejected");

  assert.equal(
    await validateAuthenticationSession(staff, true),
    null
  );

  pass("Revoked administrator session cannot be renewed");

  console.log(`\n===== ${passed}/29 SESSION SECURITY CHECKS PASSED =====`);

  assert.equal(passed, 29);

} finally {
  try {
    if (createdSessions.length > 0) {
      const cleanup = await pool.query(`
        DELETE FROM public.authentication_sessions
        WHERE id = ANY($1::text[])
      `, [createdSessions]);

      assert.equal(
        cleanup.rowCount,
        createdSessions.length
      );

      console.log(
        "PASS: Temporary authentication sessions removed"
      );
    }
  } finally {
    await pool.end();
  }
}
