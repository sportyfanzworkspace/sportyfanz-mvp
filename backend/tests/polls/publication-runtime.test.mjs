import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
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

const testKey = `runtime-test:publication:${randomUUID()}`;

function pass(message) {
  console.log(`PASS ${++passed}: ${message}`);
}

async function getJob(id) {
  return (
    await pool.query(`
      SELECT *
      FROM public.poll_generation_jobs
      WHERE "id" = $1
    `, [id])
  ).rows[0];
}

try {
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

  const jobs = await import(
    "../../src/lib/polls/ai/job-service.ts"
  );

  const fingerprints = await import(
    "../../src/lib/polls/ai/content-fingerprint.ts"
  );

  const verificationService = await import(
    "../../src/lib/polls/ai/verification-persistence.ts"
  );

  const publication = await import(
    "../../src/lib/polls/ai/publication-service.ts"
  );

  const closure = await import(
    "../../src/lib/polls/ai/closure-service.ts"
  );

  await settings.ensurePollSettings();

  await pool.query(`
    UPDATE public.poll_automation_settings
    SET
      "enabled" = true,
      "generateImages" = false,
      "updatedAt" = NOW()
    WHERE "settingsKey" = 'GLOBAL'
  `);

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

  const content = {
    source: "TEMPLATE",
    category: "SCHEDULED",
    sport: "Football",
    question:
      `Which football coaching approach would you prefer in this test scenario ${randomUUID()}?`,
    description:
      "Temporary isolated runtime test poll.",
    options: [
      "Develop young players",
      "Prioritise experienced players",
      "Balance youth and experience",
    ],
    sources: [],
  };

  const request = {
    category: "SCHEDULED",
    sports: ["Football"],
    excludedQuestions: [],
    sources: [],
  };

  const verification = {
    verified: true,
    contentFingerprint:
      fingerprints.createPollVerificationFingerprint(
        content
      ),
    verificationMethod:
      "POLL_AI_EDITORIAL_VERIFICATION_V1",
    evidenceData: JSON.stringify({
      version: 1,
      category: request.category,
      sports: request.sports,
      match: null,
      sources: [],
    }),
    verificationData: JSON.stringify({
      version: 1,
      checks: {
        factualPremisesSupported: true,
        opinionBased: true,
        neutralOptions: true,
        distinctOptions: true,
        appropriateContent: true,
        relevantToSport: true,
        eventContextSupported: true,
        suitableFor24Hours: true,
        substantiallyUnique: true,
        imagePromptAppropriate: true,
      },
      failedChecks: [],
      reason:
        "Synthetic verification for isolated runtime testing.",
    }),
    verifierModel: "gemini-3.1-flash-lite",
  };

  async function createJob(slot) {
    const result = await pool.query(`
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
        $1,
        'SCHEDULED',
        to_char(
          clock_timestamp() AT TIME ZONE 'Africa/Lagos',
          'YYYY-MM-DD'
        ),
        $2,
        $3,
        $4,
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
      `${testKey}:${slot}`,
      slot,
      snapshot.revision,
      JSON.stringify(snapshot),
    ]);

    const job = await jobs.acquireNextPollJob();

    assert.ok(job);
    assert.equal(job.id, result.rows[0].id);

    await jobs.savePollJobCheckpoint(job, {
      stage: "VERIFYING",
      generatedContent: JSON.stringify(content),
    });

    return job;
  }

  const job = await createJob(1);

  console.log("\n===== VERIFICATION PROTECTION =====");

  await assert.rejects(
    verificationService.persistPollVerification(
      job,
      content,
      request,
      {
        ...verification,
        contentFingerprint: "invalid",
      }
    ),
    /INVALID_POLL_VERIFICATION/
  );

  pass("Invalid verification fingerprint rejected");

  await assert.rejects(
    verificationService.persistPollVerification(
      job,
      content,
      request,
      {
        ...verification,
        evidenceData: "{}",
      }
    ),
    /VERIFICATION_EVIDENCE_MISMATCH/
  );

  pass("Mismatched verification evidence rejected");

  await verificationService.persistPollVerification(
    job,
    content,
    request,
    verification
  );

  let row = await getJob(job.id);

  assert.equal(row.stage, "GENERATING_IMAGE");
  assert.equal(
    row.verificationData,
    JSON.stringify(verification)
  );

  const saved = await pool.query(`
    SELECT *
    FROM public.poll_content_verifications
    WHERE "jobId" = $1
  `, [job.id]);

  assert.equal(saved.rowCount, 1);
  assert.equal(saved.rows[0].verified, true);

  pass("Valid verification persists and advances job");

  await jobs.savePollJobCheckpoint(job, {
    stage: "READY",
    imageManifest: "null",
  });

  console.log("\n===== PUBLICATION PROTECTION =====");

  await assert.rejects(
    publication.publishGeneratedPoll(
      { ...job, lockToken: "invalid-token" },
      content,
      verification,
      null
    ),
    /PUBLICATION_LEASE_OR_WINDOW_INVALID/
  );

  pass("Invalid worker lease cannot publish poll");

  await assert.rejects(
    publication.publishGeneratedPoll(
      job,
      content,
      { ...verification, verified: false },
      null
    ),
    /PUBLICATION_VERIFICATION_REQUIRED/
  );

  pass("Unverified content cannot be published");

  await pool.query(`
    DELETE FROM public.poll_content_verifications
    WHERE "jobId" = $1
  `, [job.id]);

  await assert.rejects(
    publication.publishGeneratedPoll(
      job,
      content,
      verification,
      null
    ),
    /PERSISTED_VERIFICATION_REQUIRED/
  );

  pass("Publication requires persisted verification");

  // Restore verification through the actual service.
  await pool.query(`
    UPDATE public.poll_generation_jobs
    SET
      "stage" = 'VERIFYING',
      "imageManifest" = NULL
    WHERE "id" = $1
  `, [job.id]);

  await verificationService.persistPollVerification(
    job,
    content,
    request,
    verification
  );

  await jobs.savePollJobCheckpoint(job, {
    stage: "READY",
    imageManifest: "null",
  });

  console.log("\n===== CONCURRENT PUBLICATION =====");

  const results = await Promise.all(
    Array.from(
      { length: 3 },
      () => publication.publishGeneratedPoll(
        job,
        content,
        verification,
        null
      )
    )
  );

  assert.equal(
    results.filter(
      result => !result.alreadyPublished
    ).length,
    1
  );

  assert.equal(
    new Set(results.map(result => result.pollId)).size,
    1
  );

  const pollId = results[0].pollId;

  pass("Concurrent publication creates exactly one poll");

  const poll = (
    await pool.query(`
      SELECT *
      FROM public.polls
      WHERE "id" = $1
    `, [pollId])
  ).rows[0];

  assert.equal(poll.status, "ACTIVE");
  assert.equal(poll.source, "TEMPLATE");
  assert.equal(poll.category, "SCHEDULED");
  assert.equal(poll.sport, "Football");
  assert.equal(poll.pointsReward, 2);

  assert.equal(
    new Date(poll.endsAt).getTime() -
    new Date(poll.startsAt).getTime(),
    24 * 60 * 60 * 1000
  );

  pass("Published poll has 24-hour duration and 2 Fan Points");

  const options = await pool.query(`
    SELECT "label"
    FROM public.poll_options
    WHERE "pollId" = $1
    ORDER BY "id"
  `, [pollId]);

  assert.deepEqual(
    options.rows.map(option => option.label),
    content.options
  );

  pass("All poll options are persisted correctly");

  row = await getJob(job.id);

  assert.equal(row.status, "COMPLETED");
  assert.equal(row.stage, "PUBLISHED");
  assert.equal(row.lockToken, null);
  assert.ok(row.completedAt);

  pass("Successful publication completes job and releases lease");

  const ledger = await pool.query(`
    SELECT *
    FROM public.poll_automation_publications
    WHERE "jobId" = $1
  `, [job.id]);

  assert.equal(ledger.rowCount, 1);
  assert.equal(ledger.rows[0].pollId, pollId);

  pass("Publication ledger contains exactly one record");

  console.log(
    "\n===== PROGRESSIVE RESOURCE ALLOCATION ====="
  );

  const usageController = await import(
    "../../src/lib/polls/ai/usage-controller.ts"
  );

  const usageDate =
    ledger.rows[0].publicationDate;

  await pool.query(`
    UPDATE public.poll_automation_settings
    SET
      "maxTextRequestsPerDay" = 40,
      "maxImageRequestsPerDay" = 16
    WHERE "settingsKey" = 'GLOBAL'
  `);

  const initialUsage = await pool.query(`
    SELECT COUNT(*)::integer AS count
    FROM public.poll_automation_usage
  `);

  assert.equal(
    initialUsage.rows[0].count,
    0,
    "Resource test requires empty usage accounting"
  );

  // Simulate eight already-consumed requests.
  // No external AI provider is called.
  for (let index = 0; index < 8; index++) {
    await usageController.reservePollUsage(
      "TEXT",
      "ESSENTIAL"
    );
  }

  const ninth =
    await usageController.reservePollUsage(
      "TEXT",
      "OPTIONAL"
    );

  assert.equal(ninth.requestNumber, 9);
  assert.equal(ninth.usageDate, usageDate);
  assert.equal(ninth.dailyLimit, 40);

  pass("Completed publication releases protected capacity");

  const tenth =
    await usageController.reservePollUsage(
      "TEXT",
      "OPTIONAL"
    );

  assert.equal(tenth.requestNumber, 10);

  pass("One completed poll releases exactly two slots");

  await assert.rejects(
    usageController.reservePollUsage(
      "TEXT",
      "OPTIONAL"
    ),
    /OPTIONAL_TEXT_BUDGET_UNAVAILABLE/
  );

  pass("Remaining essential capacity stays protected");

  const essential =
    await usageController.reservePollUsage(
      "TEXT",
      "ESSENTIAL"
    );

  assert.equal(essential.requestNumber, 11);

  pass("Essential requests continue after optional rejection");

  const image =
    await usageController.reservePollUsage(
      "IMAGE",
      "OPTIONAL"
    );

  assert.equal(image.requestNumber, 1);
  assert.equal(image.dailyLimit, 16);

  pass("Image allowance remains independent");

  const recordedUsage = await pool.query(`
    SELECT
      "textRequests",
      "imageRequests"
    FROM public.poll_automation_usage
    WHERE "usageDate" = $1
  `, [usageDate]);

  assert.equal(
    recordedUsage.rows[0].textRequests,
    11
  );

  assert.equal(
    recordedUsage.rows[0].imageRequests,
    1
  );

  pass("Rejected optional requests do not consume quota");

  // Temporarily move the completed job outside
  // today's completion window to verify exclusion.
  await pool.query(`
    UPDATE public.poll_generation_jobs
    SET "completedAt" =
      "completedAt" - INTERVAL '1 day'
    WHERE "id" = $1
  `, [job.id]);

  try {
    await assert.rejects(
      usageController.reservePollUsage(
        "TEXT",
        "OPTIONAL"
      ),
      /OPTIONAL_TEXT_BUDGET_UNAVAILABLE/
    );

    pass("Previous-day completion cannot release today's capacity");

  } finally {
    await pool.query(`
      UPDATE public.poll_generation_jobs
      SET "completedAt" = $2
      WHERE "id" = $1
    `, [
      job.id,
      row.completedAt,
    ]);
  }

  console.log("\n===== DUPLICATE CONTENT PROTECTION =====");

  const duplicateJob = await createJob(2);

  await verificationService.persistPollVerification(
    duplicateJob,
    content,
    request,
    verification
  );

  await jobs.savePollJobCheckpoint(duplicateJob, {
    stage: "READY",
    imageManifest: "null",
  });

  await assert.rejects(
    publication.publishGeneratedPoll(
      duplicateJob,
      content,
      verification,
      null
    ),
    /DUPLICATE_PUBLICATION_CONTENT|DUPLICATE_PUBLICATION_FINGERPRINT|DUPLICATE_POLL_QUESTION/
  );

  pass("Different job cannot publish duplicate poll content");

  console.log("\n===== AUTOMATIC CLOSURE =====");

  const beforeExpiry =
    await closure.closeExpiredGeneratedPolls();

  assert.equal(beforeExpiry.closedPolls, 0);

  pass("Unexpired automatic poll remains active");

  await pool.query(`
    UPDATE public.polls
    SET
      "startsAt" = NOW() - INTERVAL '25 hours',
      "publishedAt" = NOW() - INTERVAL '25 hours',
      "endsAt" = NOW() - INTERVAL '1 hour',
      "updatedAt" = NOW()
    WHERE "id" = $1
  `, [pollId]);

  await pool.query(`
    UPDATE public.poll_automation_settings
    SET
      "enabled" = false,
      "updatedAt" = NOW()
    WHERE "settingsKey" = 'GLOBAL'
  `);

  process.env.AI_POLLS_ENABLED = "false";

  const closed =
    await closure.closeExpiredGeneratedPolls();

  assert.equal(closed.closedPolls, 1);

  const closedPoll = (
    await pool.query(`
      SELECT "status"
      FROM public.polls
      WHERE "id" = $1
    `, [pollId])
  ).rows[0];

  assert.equal(closedPoll.status, "CLOSED");

  pass("Expired poll closes even when automation is disabled");

  assert.equal(
    (await closure.closeExpiredGeneratedPolls())
      .closedPolls,
    0
  );

  pass("Repeated closure is idempotent");

} finally {
  try {
    if (cleanupAllowed) {
      const client = await pool.connect();

      try {
        await client.query("BEGIN");

        const created = await client.query(`
          SELECT p."pollId"
          FROM public.poll_automation_publications p
          JOIN public.poll_generation_jobs j
            ON j."id" = p."jobId"
          WHERE j."jobKey" LIKE $1
        `, [`${testKey}:%`]);

        const pollIds = created.rows.map(
          row => row.pollId
        );

        await client.query(`
          DELETE FROM public.poll_automation_publications
          WHERE "jobId" IN (
            SELECT "id"
            FROM public.poll_generation_jobs
            WHERE "jobKey" LIKE $1
          )
        `, [`${testKey}:%`]);

        await client.query(`
          DELETE FROM public.poll_content_verifications
          WHERE "jobId" IN (
            SELECT "id"
            FROM public.poll_generation_jobs
            WHERE "jobKey" LIKE $1
          )
        `, [`${testKey}:%`]);

        await client.query(`
          DELETE FROM public.poll_options
          WHERE "pollId" = ANY($1::integer[])
        `, [pollIds]);

        await client.query(`
          DELETE FROM public.polls
          WHERE "id" = ANY($1::integer[])
        `, [pollIds]);

        await client.query(`
          DELETE FROM public.poll_generation_jobs
          WHERE "jobKey" LIKE $1
        `, [`${testKey}:%`]);

        await client.query(`
          DELETE FROM public.poll_automation_settings
          WHERE "settingsKey" = 'GLOBAL'
        `);

        await client.query("COMMIT");

        console.log(
          "PASS: Temporary publication test data removed"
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
  `\n===== ${passed} PUBLICATION AND CLOSURE TESTS PASSED =====`
);

process.exit(0);
