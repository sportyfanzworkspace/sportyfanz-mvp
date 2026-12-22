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

async function databaseNow() {
  const result = await pool.query(`
    SELECT
      (
        EXTRACT(EPOCH FROM clock_timestamp()) * 1000
      )::bigint::text AS "nowMs"
  `);

  return Number(result.rows[0].nowMs);
}

const iso = value => new Date(value).toISOString();

try {
  for (const table of [
    "poll_automation_publications",
    "poll_content_verifications",
    "poll_generation_jobs",
    "poll_event_candidates",
    "poll_automation_worker_leases",
    "poll_automation_request_successes",
    "poll_automation_usage",
    "poll_automation_settings",
  ]) {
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

  // Event scheduling intentionally stops shortly
  // before Lagos midnight.
  const clock = await pool.query(`
    SELECT EXTRACT(EPOCH FROM (
      (
        (
          (clock_timestamp()
            AT TIME ZONE 'Africa/Lagos')::date + 1
        )::timestamp AT TIME ZONE 'Africa/Lagos'
      ) - clock_timestamp()
    ))::integer AS remaining
  `);

  assert.ok(
    clock.rows[0].remaining > 300,
    "Run this test at least five minutes before Lagos midnight"
  );

  cleanupAllowed = true;

  const settings = await import(
    "../../src/lib/polls/ai/settings-service.ts"
  );

  const events = await import(
    "../../src/lib/polls/ai/event-candidate-service.ts"
  );

  const scheduler = await import(
    "../../src/lib/polls/ai/event-scheduler.ts"
  );

  await settings.ensurePollSettings();

  const now = await databaseNow();

  function newsInput(index) {
    return {
      category: "BREAKING_NEWS",
      sport: "Football",
      eventType: "RUNTIME_TEST_NEWS",
      eventAt: iso(now - 120000),
      expiresAt: iso(now + 600000),
      newsEvidence: {
        url:
          `https://www.bbc.com/sport/runtime-test-${index}`,
        title: `Synthetic sports news ${index}`,
        retrievedAt: iso(now - 1000),
        excerpt:
          "Synthetic evidence for isolated event scheduling tests only.",
      },
    };
  }

  function matchInput(category, index, sport = "Football") {
    const pre = category === "PRE_MATCH";
    const live = category === "LIVE_MATCH";

    const kickoffAt = pre
      ? iso(now + 3600000)
      : iso(now - 7200000);

    const observedAt = iso(now - 1000);

    return {
      category,
      sport,
      eventType: "RUNTIME_TEST_MATCH",
      eventAt: pre ? kickoffAt : observedAt,
      expiresAt: iso(now + 600000),
      matchEvidence: {
        sport,
        fixtureProvider:
          sport === "Football"
            ? "API_SPORTS_FOOTBALL"
            : "API_SPORTS_BASKETBALL",
        fixtureId: String(9000000 + index),
        competitionId: "999999",
        homeTeam: `Test Home ${index}`,
        awayTeam: `Test Away ${index}`,
        status: pre
          ? "SCHEDULED"
          : live
            ? "LIVE"
            : "FINISHED",
        providerStatus: pre
          ? "NS"
          : live
            ? "2H"
            : "FT",
        homeScore: pre ? null : 2,
        awayScore: pre ? null : 1,
        kickoffAt,
        observedAt,
      },
    };
  }

  console.log("\n===== DISABLED EVENT AUTOMATION =====");

  assert.equal(
    (await events.registerPollEventCandidate(
      newsInput(1)
    )).registered,
    false
  );

  assert.equal(
    (await scheduler.schedulePollEventJobs()).enabled,
    false
  );

  pass("Disabled automation prevents event registration and scheduling");

  await pool.query(`
    UPDATE public.poll_automation_settings
    SET
      "enabled" = true,
      "generateImages" = false,
      "footballPriority" = true,
      "liveMatchPriority" = true,
      "updatedAt" = NOW()
    WHERE "settingsKey" = 'GLOBAL'
  `);

  console.log("\n===== EVENT VALIDATION =====");

  await assert.rejects(
    events.registerPollEventCandidate({
      ...newsInput(1),
      expiresAt: iso(now - 1000),
    }),
    /INVALID_POLL_EVENT_EXPIRY/
  );

  pass("Expired event input is rejected");

  const untrusted = newsInput(1);

  untrusted.newsEvidence.url =
    "https://example.com/untrusted-news";

  await assert.rejects(
    events.registerPollEventCandidate(untrusted),
    /UNTRUSTED_POLL_NEWS_SOURCE/
  );

  pass("Untrusted news source is rejected");

  const invalidLive = matchInput("LIVE_MATCH", 1);

  invalidLive.matchEvidence.status = "FINISHED";

  await assert.rejects(
    events.registerPollEventCandidate(invalidLive),
    /INVALID_LIVE_MATCH_EVENT/
  );

  pass("Finished match cannot register as a live event");

  console.log("\n===== EVENT REGISTRATION =====");

  const originalNews = newsInput(1);

  const first =
    await events.registerPollEventCandidate(
      originalNews
    );

  assert.equal(first.registered, true);
  assert.ok(first.candidateId);

  pass("Valid news event registers successfully");

  const duplicate = {
    ...originalNews,
    newsEvidence: {
      ...originalNews.newsEvidence,
      url:
        originalNews.newsEvidence.url +
        "?utm_source=runtime-test#duplicate",
    },
  };

  assert.equal(
    (await events.registerPollEventCandidate(
      duplicate
    )).registered,
    false
  );

  pass("Canonical news URL prevents duplicate event registration");

  const newerNews = {
    ...originalNews,
    newsEvidence: {
      ...originalNews.newsEvidence,
      retrievedAt: iso(await databaseNow() - 100),
    },
  };

  const refreshed =
    await events.registerPollEventCandidate(
      newerNews
    );

  assert.equal(refreshed.registered, true);
  assert.equal(
    refreshed.candidateId,
    first.candidateId
  );

  pass("Newer evidence updates existing pending candidate");

  for (let index = 2; index <= 4; index++) {
    assert.equal(
      (await events.registerPollEventCandidate(
        newsInput(index)
      )).registered,
      true
    );
  }

  for (const category of [
    "PRE_MATCH",
    "LIVE_MATCH",
    "POST_MATCH",
  ]) {
    for (let index = 1; index <= 4; index++) {
      assert.equal(
        (await events.registerPollEventCandidate(
          matchInput(category, index)
        )).registered,
        true
      );
    }
  }

  const basketball =
    await events.registerPollEventCandidate(
      matchInput("LIVE_MATCH", 10, "Basketball")
    );

  assert.equal(basketball.registered, true);

  pass("Multi-sport match events register successfully");

  const candidateRows = await pool.query(`
    SELECT *
    FROM public.poll_event_candidates
  `);

  assert.equal(candidateRows.rowCount, 17);

  const footballLive = candidateRows.rows.find(
    row =>
      row.category === "LIVE_MATCH" &&
      row.sport === "Football"
  );

  const basketballLive = candidateRows.rows.find(
    row =>
      row.category === "LIVE_MATCH" &&
      row.sport === "Basketball"
  );

  const footballPre = candidateRows.rows.find(
    row =>
      row.category === "PRE_MATCH" &&
      row.sport === "Football"
  );

  assert.ok(
    footballLive.priority > basketballLive.priority
  );

  pass("Football priority exceeds equivalent basketball event");

  assert.ok(
    footballLive.priority > footballPre.priority
  );

  pass("Live football receives higher priority than pre-match football");

  console.log("\n===== CONCURRENT EVENT SCHEDULING =====");

  const runs = await Promise.all(
    Array.from(
      { length: 6 },
      () => scheduler.schedulePollEventJobs()
    )
  );

  assert.equal(
    runs.reduce(
      (sum, result) => sum + result.createdJobs,
      0
    ),
    11
  );

  const grouped = await pool.query(`
    SELECT
      "category",
      COUNT(*)::integer AS count
    FROM public.poll_generation_jobs
    GROUP BY "category"
  `);

  const counts = Object.fromEntries(
    grouped.rows.map(
      row => [row.category, row.count]
    )
  );

  assert.deepEqual(counts, {
    BREAKING_NEWS: 2,
    PRE_MATCH: 3,
    LIVE_MATCH: 3,
    POST_MATCH: 3,
  });

  pass("Concurrent scheduling enforces all four event-category limits");

  const identities = await pool.query(`
    SELECT
      COUNT(*)::integer AS total,
      COUNT(DISTINCT "eventCandidateId")::integer
        AS distinct_events
    FROM public.poll_generation_jobs
  `);

  assert.equal(identities.rows[0].total, 11);
  assert.equal(
    identities.rows[0].distinct_events,
    11
  );

  pass("Each event candidate creates at most one job");

  const queued = await pool.query(`
    SELECT COUNT(*)::integer AS count
    FROM public.poll_event_candidates
    WHERE "status" = 'QUEUED'
  `);

  assert.equal(queued.rows[0].count, 11);

  pass("Scheduled candidates transition atomically to QUEUED");

  const liveJobs = await pool.query(`
    SELECT "sport"
    FROM public.poll_generation_jobs
    WHERE "category" = 'LIVE_MATCH'
  `);

  assert.equal(liveJobs.rowCount, 3);

  assert.ok(
    liveJobs.rows.every(
      row => row.sport === "Football"
    )
  );

  pass("Higher-priority football events receive available live slots");

  assert.equal(
    (await scheduler.schedulePollEventJobs())
      .createdJobs,
    0
  );

  pass("Repeated event scheduling cannot exceed category limits");

  console.log("\n===== FAILED EVENT RECONCILIATION =====");

  const failed = await pool.query(`
    UPDATE public.poll_generation_jobs
    SET
      "status" = 'FAILED',
      "completedAt" = NOW(),
      "lastErrorCode" = 'RUNTIME_TEST_FAILURE',
      "updatedAt" = NOW()
    WHERE "id" = (
      SELECT "id"
      FROM public.poll_generation_jobs
      WHERE "category" = 'BREAKING_NEWS'
      ORDER BY "id"
      LIMIT 1
    )
    RETURNING "eventCandidateId"
  `);

  const failedCandidateId =
    failed.rows[0].eventCandidateId;

  const reconciliation =
    await scheduler.schedulePollEventJobs();

  assert.equal(
    reconciliation.reconciledCandidates,
    1
  );

  const failedCandidate = await pool.query(`
    SELECT "status"
    FROM public.poll_event_candidates
    WHERE "id" = $1
  `, [failedCandidateId]);

  assert.equal(
    failedCandidate.rows[0].status,
    "REJECTED"
  );

  pass("Failed generation job reconciles candidate to REJECTED");

  assert.equal(reconciliation.createdJobs, 0);

  pass("Failed jobs retain daily allocation and cannot trigger unlimited retries");

  console.log("\n===== EXPIRED EVENT CANDIDATES =====");

  const expired = await pool.query(`
    UPDATE public.poll_event_candidates
    SET
      "detectedAt" = NOW() - INTERVAL '10 minutes',
      "expiresAt" = NOW() - INTERVAL '1 minute',
      "updatedAt" = NOW()
    WHERE "id" = (
      SELECT "id"
      FROM public.poll_event_candidates
      WHERE "status" = 'PENDING'
      ORDER BY "id"
      LIMIT 1
    )
    RETURNING "id"
  `);

  assert.equal(expired.rowCount, 1);

  const expiry =
    await scheduler.schedulePollEventJobs();

  assert.equal(expiry.expiredCandidates, 1);

  const expiredRow = await pool.query(`
    SELECT "status"
    FROM public.poll_event_candidates
    WHERE "id" = $1
  `, [expired.rows[0].id]);

  assert.equal(
    expiredRow.rows[0].status,
    "EXPIRED"
  );

  pass("Expired pending candidate transitions to EXPIRED");

  assert.equal(expiry.createdJobs, 0);

  pass("Expired candidates cannot generate additional jobs");

  console.log("\n===== FINAL EVENT ALLOCATION =====");

  const final = await pool.query(`
    SELECT COUNT(*)::integer AS count
    FROM public.poll_generation_jobs
  `);

  assert.equal(final.rows[0].count, 11);

  pass("Event jobs remain within the approved eleven-slot allocation");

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
          DELETE FROM public.poll_event_candidates
        `);

        await client.query(`
          DELETE FROM public.poll_automation_settings
          WHERE "settingsKey" = 'GLOBAL'
        `);

        await client.query("COMMIT");

        console.log(
          "PASS: Temporary event scheduling test data removed"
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
  `\n===== ${passed} EVENT SCHEDULING TESTS PASSED =====`
);

process.exit(0);
