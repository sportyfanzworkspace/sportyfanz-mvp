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

  console.log("\n===== OPTIONAL RESOURCE CONCURRENCY =====");

  // The initial safety check requires unused Polls
  // automation tables in the disposable database.
  // Reset only the usage records created by this test.

  const resetClient = await pool.connect();

  try {
    await resetClient.query("BEGIN");

    await resetClient.query(`
      DELETE FROM
        public.poll_automation_request_successes
    `);

    await resetClient.query(`
      DELETE FROM public.poll_automation_usage
    `);

    await resetClient.query(`
      UPDATE public.poll_automation_settings
      SET
        "maxTextRequestsPerDay" = 40,
        "maxImageRequestsPerDay" = 16,
        "updatedAt" = NOW()
      WHERE "settingsKey" = 'GLOBAL'
    `);

    await resetClient.query("COMMIT");

  } catch (error) {
    await resetClient.query("ROLLBACK")
      .catch(() => {});

    throw error;

  } finally {
    resetClient.release();
  }

  const optionalResults = await Promise.allSettled(
    Array.from(
      { length: 12 },
      () => usage.reservePollUsage(
        "TEXT",
        "OPTIONAL"
      )
    )
  );

  const optionalAccepted = optionalResults
    .filter(result => result.status === "fulfilled")
    .map(result => result.value);

  const optionalRejected = optionalResults
    .filter(result => result.status === "rejected");

  assert.equal(optionalAccepted.length, 8);
  assert.equal(optionalRejected.length, 4);

  assert.ok(
    optionalRejected.every(
      result =>
        result.reason?.code ===
          "OPTIONAL_TEXT_BUDGET_UNAVAILABLE"
    )
  );

  pass("Concurrent optional requests respect protected allowance");

  assert.equal(
    new Set(
      optionalAccepted.map(
        reservation => reservation.requestNumber
      )
    ).size,
    8
  );

  pass("Optional reservations have unique request numbers");

  let protectedTotals =
    await usage.getTodayPollUsage();

  assert.equal(
    Number(protectedTotals.textRequests),
    8
  );

  pass("Rejected optional requests do not consume usage");

  let providerCalls = 0;

  await assert.rejects(
    () => usage.withPollUsage(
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

  pass("Optional exhaustion prevents provider execution");

  // Retain concurrent database reservations without
  // overwhelming the shared three-connection pool.
  //
  // Every batch contains six simultaneous requests.
  // All 36 original reservations are still attempted.
  // No failed reservation is retried.

  const essentialResults = [];

  const essentialRequestCount = 36;
  const essentialBatchSize = 6;

  for (
    let offset = 0;
    offset < essentialRequestCount;
    offset += essentialBatchSize
  ) {
    const batchSize = Math.min(
      essentialBatchSize,
      essentialRequestCount - offset
    );

    const startedAt = Date.now();

    const batch = await Promise.allSettled(
      Array.from(
        { length: batchSize },
        () => usage.reservePollUsage(
          "TEXT",
          "ESSENTIAL"
        )
      )
    );

    essentialResults.push(...batch);

    console.log(
      "Essential reservation batch:",
      {
        batch: offset / essentialBatchSize + 1,
        attempted: batch.length,
        accepted: batch.filter(
          result => result.status === "fulfilled"
        ).length,
        rejected: batch.filter(
          result => result.status === "rejected"
        ).length,
        elapsedMs: Date.now() - startedAt,
      }
    );
  }

  assert.equal(
    essentialResults.length,
    essentialRequestCount
  );

  const essentialAccepted = essentialResults
    .filter(result => result.status === "fulfilled")
    .map(result => result.value);

  const essentialRejected = essentialResults
    .filter(result => result.status === "rejected");

  console.log(
    "\n===== ESSENTIAL RESERVATION DIAGNOSTICS ====="
  );

  console.log(
    "Accepted:", essentialAccepted.length
  );

  console.log(
    "Rejected:", essentialRejected.length
  );

  console.log(
    "Accepted request numbers:",
    essentialAccepted
      .map(item => item.requestNumber)
      .sort((a, b) => a - b)
  );

  const rejectionCounts = {};

  for (const result of essentialRejected) {
    const error = result.reason;

    const code =
      typeof error?.code === "string" &&
      /^[A-Z0-9_]{1,100}$/i.test(error.code)
        ? error.code
        : "NO_ERROR_CODE";

    rejectionCounts[code] =
      (rejectionCounts[code] ?? 0) + 1;

    console.log("Rejected reservation:", {
      name: error?.name,
      code,
      connectionTimeout:
        /timeout/i.test(error?.message ?? ""),
      connectionFailure:
        /connection/i.test(error?.message ?? ""),
      deadlock:
        /deadlock/i.test(error?.message ?? ""),
      serializationFailure:
        /serializ/i.test(error?.message ?? ""),
    });
  }

  console.log(
    "Rejection counts:",
    rejectionCounts
  );

  const diagnosticTotals =
    await usage.getTodayPollUsage();

  console.log(
    "Recorded text requests:",
    Number(diagnosticTotals.textRequests)
  );

  console.log(
    "Recorded image requests:",
    Number(diagnosticTotals.imageRequests)
  );

  assert.equal(essentialAccepted.length, 32);
  assert.equal(essentialRejected.length, 4);

  assert.ok(
    essentialRejected.every(
      result =>
        result.reason?.code ===
          "DAILY_TEXT_LIMIT_REACHED"
    )
  );

  pass("Essential requests retain protected capacity");

  const allReservations = [
    ...optionalAccepted,
    ...essentialAccepted,
  ];

  assert.equal(
    new Set(
      allReservations.map(
        reservation => reservation.requestNumber
      )
    ).size,
    40
  );

  pass("All concurrent text reservations remain unique");

  protectedTotals =
    await usage.getTodayPollUsage();

  assert.equal(
    Number(protectedTotals.textRequests),
    40
  );

  pass("Combined requests never exceed daily hard limit");

  const independentImage =
    await usage.reservePollUsage("IMAGE");

  assert.equal(
    independentImage.requestNumber,
    1
  );

  assert.equal(
    independentImage.dailyLimit,
    16
  );

  pass("Text exhaustion does not consume image allowance");

  await Promise.all([
    usage.recordPollUsageSuccess(
      optionalAccepted[0],
      100
    ),
    usage.recordPollUsageSuccess(
      optionalAccepted[0],
      100
    ),
  ]);

  protectedTotals =
    await usage.getTodayPollUsage();

  assert.equal(
    Number(protectedTotals.successfulTextRequests),
    1
  );

  assert.equal(
    Number(protectedTotals.textTokens),
    100
  );

  pass("Concurrent optional success accounting is idempotent");

  await pool.query(`
    UPDATE public.poll_automation_settings
    SET
      "enabled" = false,
      "updatedAt" = NOW()
    WHERE "settingsKey" = 'GLOBAL'
  `);

  await assert.rejects(
    () => usage.reservePollUsage(
      "TEXT",
      "OPTIONAL"
    ),
    /AUTOMATION_DISABLED/
  );

  await assert.rejects(
    () => usage.reservePollUsage(
      "TEXT",
      "ESSENTIAL"
    ),
    /AUTOMATION_DISABLED/
  );

  pass("Disabled automation rejects both request priorities");

  console.log(
    "\n===== EXTREME CONCURRENCY SAFETY ====="
  );

  // Reset only the records created by this isolated
  // runtime test. The initial empty-table guard
  // remains mandatory.

  const stressReset = await pool.connect();

  try {
    await stressReset.query("BEGIN");

    await stressReset.query(`
      DELETE FROM
        public.poll_automation_request_successes
    `);

    await stressReset.query(`
      DELETE FROM public.poll_automation_usage
    `);

    await stressReset.query(`
      UPDATE public.poll_automation_settings
      SET
        "enabled" = true,
        "maxTextRequestsPerDay" = 40,
        "maxImageRequestsPerDay" = 16,
        "updatedAt" = NOW()
      WHERE "settingsKey" = 'GLOBAL'
    `);

    await stressReset.query("COMMIT");

  } catch (error) {
    await stressReset.query("ROLLBACK")
      .catch(() => {});

    throw error;

  } finally {
    stressReset.release();
  }

  const stressStartedAt = Date.now();

  const stressResults = await Promise.allSettled(
    Array.from(
      { length: 48 },
      () => usage.reservePollUsage(
        "TEXT",
        "ESSENTIAL"
      )
    )
  );

  const stressAccepted = stressResults
    .filter(result => result.status === "fulfilled")
    .map(result => result.value);

  const stressRejected = stressResults
    .filter(result => result.status === "rejected");

  const stressTimeouts = stressRejected.filter(
    result =>
      !result.reason?.code &&
      /^(timeout exceeded when trying to connect|connection terminated due to connection timeout)$/i
        .test(result.reason?.message ?? "")
  );

  const stressLimitRejections =
    stressRejected.filter(
      result =>
        result.reason?.code ===
          "DAILY_TEXT_LIMIT_REACHED"
    );

  console.log("Stress test summary:", {
    attempted: stressResults.length,
    accepted: stressAccepted.length,
    rejected: stressRejected.length,
    connectionTimeouts: stressTimeouts.length,
    dailyLimitRejections:
      stressLimitRejections.length,
    elapsedMs: Date.now() - stressStartedAt,
  });

  assert.equal(stressResults.length, 48);

  assert.ok(stressAccepted.length > 0);
  assert.ok(stressAccepted.length <= 40);

  pass("Extreme concurrency never exceeds hard limit");

  assert.equal(
    stressRejected.length,
    stressTimeouts.length +
      stressLimitRejections.length,
    "Unexpected reservation failure during stress test"
  );

  pass("Stress failures are recognised safe rejection types");

  const stressNumbers = stressAccepted
    .map(item => item.requestNumber)
    .sort((a, b) => a - b);

  assert.equal(
    new Set(stressNumbers).size,
    stressAccepted.length
  );

  assert.ok(
    stressNumbers.every(
      (number, index) => number === index + 1
    )
  );

  pass("Stress reservations remain unique and sequential");

  let stressTotals =
    await usage.getTodayPollUsage();

  assert.equal(
    Number(stressTotals.textRequests),
    stressAccepted.length
  );

  assert.equal(
    Number(stressTotals.imageRequests),
    0
  );

  pass("Stress accounting matches committed reservations");

  // These are new reservations, not automatic retries
  // of any failed provider operation.

  const remainingCapacity =
    40 - Number(stressTotals.textRequests);

  for (
    let index = 0;
    index < remainingCapacity;
    index++
  ) {
    const reservation =
      await usage.reservePollUsage("TEXT");

    assert.equal(
      reservation.requestNumber,
      stressAccepted.length + index + 1
    );
  }

  stressTotals =
    await usage.getTodayPollUsage();

  assert.equal(
    Number(stressTotals.textRequests),
    40
  );

  pass("Unused capacity remains available after stress");

  let stressProviderCalls = 0;

  await assert.rejects(
    () => usage.withPollUsage(
      "TEXT",
      async () => {
        stressProviderCalls++;
        return { totalTokens: 100 };
      }
    ),
    /DAILY_TEXT_LIMIT_REACHED/
  );

  assert.equal(stressProviderCalls, 0);

  pass("Exhausted stress budget prevents provider execution");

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
