import assert from "node:assert/strict";
import pg from "pg";

assert.equal(
  new URL(process.env.DATABASE_URL).hostname,
  "ep-calm-forest-b4w5tvz1.c-6.us-east-2.aws.neon.tech",
  "Runtime tests must use the disposable database"
);


// Enable only the Polls services under test,
// after the isolated test bootstrap has run.
process.env.AI_POLLS_ENABLED = "true";
process.env.AI_TRIVIA_ENABLED = "false";
process.env.DISCOVERY_WORKER_ENABLED = "false";
process.env.PREDICTION_AUTOMATION_ENABLED = "false";

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 3,
});

let passed = 0;
let cleanupAllowed = false;

function pass(message) {
  passed++;
  console.log(`PASS ${passed}: ${message}`);
}

try {
  const lease = await import(
    "../../src/lib/polls/ai/worker-lease-service.ts"
  );

  const usage = await import(
    "../../src/lib/polls/ai/usage-controller.ts"
  );

  const settings = await import(
    "../../src/lib/polls/ai/settings-service.ts"
  );

  const existing = await pool.query(`
    SELECT
      (SELECT COUNT(*) FROM
        public.poll_automation_settings)::int AS settings,
      (SELECT COUNT(*) FROM
        public.poll_automation_usage)::int AS usage,
      (SELECT COUNT(*) FROM
        public.poll_automation_request_successes)::int AS successes,
      (SELECT COUNT(*) FROM
        public.poll_automation_worker_leases)::int AS leases,
      (SELECT COUNT(*) FROM
        public.poll_generation_jobs)::int AS jobs
  `);

  assert.ok(
    Object.values(existing.rows[0])
      .every(value => value === 0),
    "Expected unused Polls automation tables"
  );

  cleanupAllowed = true;

  console.log("\n===== WORKER CONCURRENCY =====");

  const acquisitions = await Promise.all(
    Array.from(
      { length: 6 },
      () => lease.acquirePollWorkerLease()
    )
  );

  const acquired = acquisitions.filter(
    token => typeof token === "string"
  );

  assert.equal(acquired.length, 1);

  const firstToken = acquired[0];

  pass("Six concurrent workers produce one lease owner");

  assert.equal(
    await lease.ownsPollWorkerLease(firstToken),
    true
  );

  pass("Active worker ownership confirmed");

  assert.equal(
    await lease.acquirePollWorkerLease(),
    null
  );

  pass("Second worker cannot acquire active lease");

  assert.equal(
    await lease.releasePollWorkerLease("invalid-token"),
    false
  );

  pass("Invalid token cannot release active lease");

  console.log("\n===== EXPIRED LEASE RECOVERY =====");

  await pool.query(`
    UPDATE public.poll_automation_worker_leases
    SET "lockExpiresAt" =
      clock_timestamp() - INTERVAL '1 second'
    WHERE "lockToken" = $1
  `, [firstToken]);

  assert.equal(
    await lease.ownsPollWorkerLease(firstToken),
    false
  );

  pass("Expired worker loses ownership");

  const secondToken =
    await lease.acquirePollWorkerLease();

  assert.ok(secondToken);
  assert.notEqual(secondToken, firstToken);

  pass("New worker recovers expired lease");

  assert.equal(
    await lease.releasePollWorkerLease(firstToken),
    false
  );

  assert.equal(
    await lease.ownsPollWorkerLease(secondToken),
    true
  );

  pass("Expired worker cannot release replacement lease");

  assert.equal(
    await lease.releasePollWorkerLease(secondToken),
    true
  );

  pass("Current worker releases its own lease");

  console.log("\n===== AUTOMATION SETTINGS =====");

  await settings.ensurePollSettings();

  const config = await pool.query(`
    SELECT *
    FROM public.poll_automation_settings
    WHERE "settingsKey" = 'GLOBAL'
  `);

  assert.equal(config.rowCount, 1);

  const row = config.rows[0];

  assert.equal(row.enabled, false);
  assert.equal(row.publicationHours, 24);
  assert.equal(row.pointsReward, 2);

  assert.equal(
    row.scheduledPollsPerDay +
    row.breakingPollsPerDay +
    row.preMatchPollsPerDay +
    row.liveMatchPollsPerDay +
    row.postMatchPollsPerDay,
    16
  );

  pass("Runtime settings initialise with approved defaults");

  await assert.rejects(
    () => usage.reservePollUsage("TEXT")
  );

  pass("Disabled automation cannot reserve AI usage");

  await pool.query(`
    UPDATE public.poll_automation_settings
    SET
      "enabled" = true,
      "maxTextRequestsPerDay" = 3,
      "maxImageRequestsPerDay" = 2,
      "updatedAt" = NOW()
    WHERE "settingsKey" = 'GLOBAL'
  `);

  console.log("\n===== CONCURRENT REQUEST LIMITS =====");

  const textResults = await Promise.allSettled(
    Array.from(
      { length: 6 },
      () => usage.reservePollUsage("TEXT")
    )
  );

  const textReservations = textResults
    .filter(result => result.status === "fulfilled")
    .map(result => result.value);

  assert.equal(textReservations.length, 3);

  assert.equal(
    new Set(
      textReservations.map(
        reservation => reservation.requestNumber
      )
    ).size,
    3
  );

  pass("Concurrent text reservations respect daily limit");

  const imageResults = await Promise.allSettled(
    Array.from(
      { length: 5 },
      () => usage.reservePollUsage("IMAGE")
    )
  );

  const imageReservations = imageResults
    .filter(result => result.status === "fulfilled")
    .map(result => result.value);

  assert.equal(imageReservations.length, 2);

  assert.equal(
    new Set(
      imageReservations.map(
        reservation => reservation.requestNumber
      )
    ).size,
    2
  );

  pass("Independent image request limit enforced");

  console.log("\n===== USAGE ACCOUNTING =====");

  await Promise.all([
    usage.recordPollUsageSuccess(
      textReservations[0], 100
    ),
    usage.recordPollUsageSuccess(
      textReservations[0], 100
    ),
  ]);

  await usage.recordPollUsageSuccess(
    imageReservations[0], 50
  );

  const totals = await usage.getTodayPollUsage();

  assert.equal(Number(totals.textRequests), 3);
  assert.equal(Number(totals.imageRequests), 2);
  assert.equal(Number(totals.successfulTextRequests), 1);
  assert.equal(Number(totals.successfulImageRequests), 1);
  assert.equal(Number(totals.textTokens), 100);
  assert.equal(Number(totals.imageTokens), 50);

  pass("Duplicate success recording does not inflate usage");

  await assert.rejects(
    () => usage.reservePollUsage("TEXT")
  );

  await assert.rejects(
    () => usage.reservePollUsage("IMAGE")
  );

  pass("Exhausted request budgets reject further reservations");

} finally {
  if (cleanupAllowed) {
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      await client.query(`
        DELETE FROM public.poll_automation_request_successes
      `);

      await client.query(`
        DELETE FROM public.poll_automation_usage
      `);

      await client.query(`
        DELETE FROM public.poll_automation_worker_leases
      `);

      await client.query(`
        DELETE FROM public.poll_automation_settings
        WHERE "settingsKey" = 'GLOBAL'
      `);

      await client.query("COMMIT");

      console.log("PASS: Temporary runtime test data removed");

    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  await pool.end();
}

console.log(`\n===== ${passed} RUNTIME TESTS PASSED =====`);

process.exit(0);
