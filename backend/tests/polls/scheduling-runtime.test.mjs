import assert from "node:assert/strict";
import pg from "pg";

assert.equal(
  new URL(process.env.DATABASE_URL).hostname,
  "ep-calm-forest-b4w5tvz1.c-6.us-east-2.aws.neon.tech"
);

process.env.AI_POLLS_ENABLED = "true";
process.env.AI_TRIVIA_ENABLED = "false";
process.env.AI_POLLS_GEMINI_API_KEY = "";
process.env.AI_TRIVIA_GEMINI_API_KEY = "";
process.env.AI_POLLS_GENERATIVE_IMAGES_ENABLED = "false";
process.env.DISCOVERY_WORKER_ENABLED = "false";
process.env.PREDICTION_AUTOMATION_ENABLED = "false";

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  max: 3,
});

let passed = 0;
let cleanupAllowed = false;

function pass(message) {
  console.log(`PASS ${++passed}: ${message}`);
}

const tables = [
  "poll_automation_publications",
  "poll_content_verifications",
  "poll_generation_jobs",
  "poll_event_candidates",
  "poll_automation_worker_leases",
  "poll_automation_request_successes",
  "poll_automation_usage",
  "poll_automation_settings",
];

async function getJob(id) {
  const result = await pool.query(`
    SELECT *
    FROM public.poll_generation_jobs
    WHERE "id" = $1
  `, [id]);

  return result.rows[0];
}

try {
  for (const table of tables) {
    const result = await pool.query(`
      SELECT COUNT(*)::integer AS count
      FROM public.${table}
    `);

    assert.equal(
      result.rows[0].count,
      0,
      `Unsafe test state: ${table} is not empty`
    );
  }

  cleanupAllowed = true;

  const settings = await import(
    "../../src/lib/polls/ai/settings-service.ts"
  );

  const scheduler = await import(
    "../../src/lib/polls/ai/scheduler.ts"
  );

  const jobs = await import(
    "../../src/lib/polls/ai/job-service.ts"
  );

  const config = await import(
    "../../src/lib/polls/ai/config.ts"
  );

  await settings.ensurePollSettings();

  console.log("\n===== DISABLED SCHEDULING =====");

  const disabled =
    await scheduler.scheduleDailyPollJobs();

  assert.equal(disabled.enabled, false);
  assert.equal(disabled.createdJobs, 0);
  assert.equal(await jobs.acquireNextPollJob(), null);

  pass("Disabled automation cannot schedule or acquire jobs");

  await pool.query(`
    UPDATE public.poll_automation_settings
    SET
      "enabled" = true,
      "generateImages" = false,
      "updatedAt" = NOW()
    WHERE "settingsKey" = 'GLOBAL'
  `);

  console.log("\n===== CONCURRENT DAILY SCHEDULING =====");

  const runs = await Promise.all(
    Array.from(
      { length: 6 },
      () => scheduler.scheduleDailyPollJobs()
    )
  );

  const totalCreated = runs.reduce(
    (sum, result) => sum + result.createdJobs,
    0
  );

  const scheduled = await pool.query(`
    SELECT *
    FROM public.poll_generation_jobs
    ORDER BY "scheduleSlot"
  `);

  assert.equal(scheduled.rowCount, totalCreated);
  assert.ok(totalCreated <= 5);

  pass("Concurrent scheduling respects daily maximum");

  assert.equal(
    new Set(
      scheduled.rows.map(row => row.jobKey)
    ).size,
    scheduled.rowCount
  );

  pass("Scheduled job identities remain unique");

  const repeated =
    await scheduler.scheduleDailyPollJobs();

  assert.equal(repeated.createdJobs, 0);

  pass("Repeated scheduling creates no duplicate jobs");

  for (const row of scheduled.rows) {
    assert.equal(row.category, "SCHEDULED");
    assert.equal(row.status, "PENDING");
    assert.equal(row.stage, "PENDING");

    const snapshot = JSON.parse(
      row.settingsSnapshot
    );

    assert.equal(snapshot.enabled, true);
    assert.equal(snapshot.publicationHours, 24);
    assert.equal(snapshot.pointsReward, 2);
    assert.equal(snapshot.revision, row.settingsRevision);

    assert.equal(
      new Date(row.expiresAt).getTime() -
      new Date(row.startsAt).getTime(),
      30 * 60 * 1000
    );
  }

  if (scheduled.rowCount > 0) {
    pass("Scheduled jobs preserve settings and publication windows");
  } else {
    console.log(
      "SKIP: No remaining daily slots at current Lagos time"
    );
  }

  // Clear only scheduling fixtures created in this test.
  await pool.query(`
    DELETE FROM public.poll_generation_jobs
  `);

  // Create a controlled job independently of the
  // current time of day.
  const rawSettings = (
    await pool.query(`
      SELECT *
      FROM public.poll_automation_settings
      WHERE "settingsKey" = 'GLOBAL'
    `)
  ).rows[0];

  const snapshot =
    settings.getPollSettingsSnapshot(
      settings.validatePollSettings(rawSettings)
    );

  const fixture = await pool.query(`
    INSERT INTO public.poll_generation_jobs (
      "jobKey",
      "category",
      "scheduleDate",
      "scheduleSlot",
      "settingsRevision",
      "settingsSnapshot",
      "status",
      "stage",
      "priority",
      "maxAttempts",
      "scheduledAt",
      "startsAt",
      "expiresAt",
      "updatedAt"
    )
    VALUES (
      'runtime-test:lifecycle',
      'SCHEDULED',
      to_char(
        clock_timestamp() AT TIME ZONE 'Africa/Lagos',
        'YYYY-MM-DD'
      ),
      1,
      $1,
      $2,
      'PENDING',
      'PENDING',
      100,
      3,
      NOW() - INTERVAL '1 minute',
      NOW() - INTERVAL '1 minute',
      NOW() + INTERVAL '20 minutes',
      NOW()
    )
    RETURNING "id"
  `, [
    snapshot.revision,
    JSON.stringify(snapshot),
  ]);

  const jobId = fixture.rows[0].id;

  console.log("\n===== CONCURRENT JOB ACQUISITION =====");

  const acquired = await Promise.all(
    Array.from(
      { length: 6 },
      () => jobs.acquireNextPollJob()
    )
  );

  const owners = acquired.filter(Boolean);

  assert.equal(owners.length, 1);

  const first = owners[0];

  assert.equal(first.id, jobId);
  assert.equal(first.attempts, 1);

  pass("Six concurrent acquisitions produce one job owner");

  await assert.rejects(
    jobs.renewPollJobLease({
      ...first,
      lockToken: "invalid-test-token",
    }),
    /JOB_LEASE_LOST_OR_DISABLED/
  );

  pass("Invalid job token cannot renew lease");

  console.log("\n===== CHECKPOINT PERSISTENCE =====");

  const checkpoint = JSON.stringify({
    runtimeTest: true,
  });

  await jobs.savePollJobCheckpoint(first, {
    stage: "VERIFYING",
    generatedContent: checkpoint,
  });

  let row = await getJob(jobId);

  assert.equal(row.stage, "VERIFYING");
  assert.equal(row.generatedContent, checkpoint);

  pass("Valid worker can persist generation checkpoint");

  console.log("\n===== EXPIRED JOB RECOVERY =====");

  await pool.query(`
    UPDATE public.poll_generation_jobs
    SET "lockExpiresAt" =
      NOW() - INTERVAL '1 second'
    WHERE "id" = $1
  `, [jobId]);

  assert.equal(
    await jobs.recoverExpiredPollJobs(),
    1
  );

  row = await getJob(jobId);

  assert.equal(row.status, "RETRY");
  assert.equal(row.lockToken, null);
  assert.equal(row.generatedContent, checkpoint);
  assert.equal(row.lastErrorCode, "LEASE_EXPIRED");
  assert.ok(row.nextRetryAt);

  pass("Expired lease recovers without losing checkpoint");

  assert.equal(
    await jobs.acquireNextPollJob(),
    null
  );

  pass("Retry backoff prevents immediate reacquisition");

  await pool.query(`
    UPDATE public.poll_generation_jobs
    SET "nextRetryAt" =
      NOW() - INTERVAL '1 second'
    WHERE "id" = $1
  `, [jobId]);

  const second =
    await jobs.acquireNextPollJob();

  assert.ok(second);
  assert.equal(second.id, jobId);
  assert.equal(second.attempts, 2);
  assert.notEqual(second.lockToken, first.lockToken);
  assert.equal(second.generatedContent, checkpoint);

  pass("Recovered job receives new lease and retains checkpoint");

  await assert.rejects(
    jobs.savePollJobCheckpoint(first, {
      stage: "READY",
    }),
    /JOB_LEASE_LOST_OR_DISABLED/
  );

  pass("Expired worker cannot overwrite replacement checkpoint");

  assert.equal(
    await jobs.failPollJob(
      first,
      "RUNTIME_TEST_ERROR",
      true
    ),
    false
  );

  pass("Expired worker cannot fail replacement job");

  console.log("\n===== RETRY AND ATTEMPT LIMIT =====");

  assert.equal(
    await jobs.failPollJob(
      second,
      "PROVIDER_ERROR",
      true
    ),
    true
  );

  row = await getJob(jobId);

  assert.equal(row.status, "RETRY");
  assert.equal(row.generatedContent, checkpoint);
  assert.equal(row.lockToken, null);

  pass("Retryable failure preserves checkpoint");

  await pool.query(`
    UPDATE public.poll_generation_jobs
    SET "nextRetryAt" =
      NOW() - INTERVAL '1 second'
    WHERE "id" = $1
  `, [jobId]);

  const third =
    await jobs.acquireNextPollJob();

  assert.ok(third);
  assert.equal(third.attempts, 3);

  assert.equal(
    await jobs.failPollJob(
      third,
      "PROVIDER_ERROR",
      true
    ),
    true
  );

  row = await getJob(jobId);

  assert.equal(row.status, "FAILED");
  assert.equal(row.nextRetryAt, null);
  assert.equal(row.lockToken, null);
  assert.ok(row.completedAt);

  pass("Maximum attempts prevent unlimited retries");

  assert.equal(
    await jobs.acquireNextPollJob(),
    null
  );

  pass("Terminal failed job cannot be reacquired");

  console.log("\n===== MISSED JOB CANCELLATION =====");

  await pool.query(`
    UPDATE public.poll_generation_jobs
    SET
      "status" = 'PENDING',
      "stage" = 'PENDING',
      "attempts" = 0,
      "scheduledAt" = NOW() - INTERVAL '30 minutes',
      "startsAt" = NOW() - INTERVAL '20 minutes',
      "expiresAt" = NOW() - INTERVAL '1 minute',
      "completedAt" = NULL,
      "nextRetryAt" = NULL,
      "lastErrorCode" = NULL,
      "generatedContent" = NULL,
      "startedAt" = NULL
    WHERE "id" = $1
  `, [jobId]);

  assert.equal(
    await jobs.cancelMissedPollJobs(),
    1
  );

  row = await getJob(jobId);

  assert.equal(row.status, "CANCELLED");
  assert.equal(row.lastErrorCode, "JOB_EXPIRED");
  assert.ok(row.completedAt);

  pass("Missed jobs are cancelled instead of published late");

} finally {
  try {
    if (cleanupAllowed) {
      const client = await pool.connect();

      try {
        await client.query("BEGIN");

        await client.query(`
          DELETE FROM public.poll_generation_jobs
        `);

        await client.query(`
          DELETE FROM public.poll_automation_settings
          WHERE "settingsKey" = 'GLOBAL'
        `);

        await client.query("COMMIT");

        console.log(
          "PASS: Temporary scheduling test data removed"
        );
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    }
  } finally {
    await pool.end();
  }
}

console.log(
  `\n===== ${passed} SCHEDULING AND JOB TESTS PASSED =====`
);

process.exit(0);
