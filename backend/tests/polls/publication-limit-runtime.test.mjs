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


  console.log("\n===== CATEGORY PUBLICATION LIMIT =====");

  // Restrict the current category allowance to one.
  // The existing job snapshot retains its original limit.
  await pool.query(`
    UPDATE public.poll_automation_settings
    SET
      "scheduledPollsPerDay" = 1,
      "updatedAt" = NOW()
    WHERE "settingsKey" = 'GLOBAL'
  `);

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

  const first = await publication.publishGeneratedPoll(
    job,
    content,
    verification,
    null
  );

  assert.equal(first.published, true);

  pass("Publication succeeds within current category allowance");

  const secondContent = {
    ...content,
    question:
      "Which stadium atmosphere makes a football match most enjoyable?",
    options: [
      "Coordinated supporter chants",
      "Traditional stadium songs",
      "Family-friendly entertainment",
    ],
  };

  const secondVerification = {
    ...verification,
    contentFingerprint:
      fingerprints.createPollVerificationFingerprint(
        secondContent
      ),
  };

  const secondJob = await createJob(2);

  await jobs.savePollJobCheckpoint(secondJob, {
    stage: "VERIFYING",
    generatedContent: JSON.stringify(secondContent),
  });

  await verificationService.persistPollVerification(
    secondJob,
    secondContent,
    request,
    secondVerification
  );

  await jobs.savePollJobCheckpoint(secondJob, {
    stage: "READY",
    imageManifest: "null",
  });

  await assert.rejects(
    publication.publishGeneratedPoll(
      secondJob,
      secondContent,
      secondVerification,
      null
    ),
    /DAILY_PUBLICATION_LIMIT_REACHED/
  );

  pass("Exhausted category allowance prevents further publication");

  const ledger = await pool.query(`
    SELECT COUNT(*)::integer AS count
    FROM public.poll_automation_publications
  `);

  assert.equal(ledger.rows[0].count, 1);

  pass("Rejected publication creates no additional ledger record");

  const secondRow = await getJob(secondJob.id);

  assert.equal(secondRow.status, "RUNNING");
  assert.equal(secondRow.stage, "READY");

  pass("Rejected publication does not incorrectly complete the job");

  // Restore the current allowance.
  await pool.query(`
    UPDATE public.poll_automation_settings
    SET
      "scheduledPollsPerDay" = 5,
      "updatedAt" = NOW()
    WHERE "settingsKey" = 'GLOBAL'
  `);

  const second = await publication.publishGeneratedPoll(
    secondJob,
    secondContent,
    secondVerification,
    null
  );

  assert.equal(second.published, true);
  assert.notEqual(second.pollId, first.pollId);

  pass("Publication succeeds when category allowance is available");

  const final = await pool.query(`
    SELECT COUNT(*)::integer AS count
    FROM public.poll_automation_publications
  `);

  assert.equal(final.rows[0].count, 2);

  pass("Publication accounting remains consistent after limit rejection");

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
  `\n===== ${passed} PUBLICATION LIMIT TESTS PASSED =====`
);

process.exit(0);
