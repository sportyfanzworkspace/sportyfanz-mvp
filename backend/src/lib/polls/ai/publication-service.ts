import "server-only";

import {
  assertRealPollImagePublication,
} from "./real-image-publication-policy";

import {
  assertFreshPollMatch,
} from "./match-publication-guard";


import {
  checkPollDuplicate,
} from "./duplicate-checker";

import {
  getPollEditorialRejections,
} from "./editorial-policy";

import {
  getScheduledPollEditorialAssignment,
} from "./scheduled-editorial-policy";

import {
  getUsedNewsUrls,
} from "./scheduled-news-service";

import {
  canonicalNewsUrl,
} from "./event-candidate-service";

import {
  assertPollVerificationEvidence,
  assertStoredPollEventEvidence,
} from "./verification-persistence";

import type {
  PollGenerationRequest,
} from "./types";


import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import {
  isPollAutomationEnabled,
  POLL_AUTOMATION_LIMITS,
  POLL_AUTOMATION_SPORTS,
  POLL_AUTOMATION_CATEGORIES,
  POLL_IMAGE_CONFIG,
} from "./config";

import {
  POLL_SETTINGS_KEY,
} from "./settings-service";

import {
  PollJobError,
  type PollGenerationJob,
} from "./job-service";

import {
  createPollContentFingerprint,
  createPollVerificationFingerprint,
  normalizePollText,
} from "./content-fingerprint";

import type {
  GeneratedPollContent,
  PollAutomationCategory,
  PollAutomationSettingsSnapshot,
  PollContentVerificationResult,
  PollImageManifest,
} from "./types";

const CATEGORY_LIMIT_FIELDS = {
  SCHEDULED: "scheduledPollsPerDay",
  BREAKING_NEWS: "breakingPollsPerDay",
  PRE_MATCH: "preMatchPollsPerDay",
  LIVE_MATCH: "liveMatchPollsPerDay",
  POST_MATCH: "postMatchPollsPerDay",
} as const;

function reject(code: string): never {
  throw new PollJobError(code);
}

function assertPublicationContent(
  content: GeneratedPollContent
): void {
  const limits = POLL_AUTOMATION_LIMITS;

  if (
    !content ||
    !["AI", "TEMPLATE"].includes(content.source) ||
    !POLL_AUTOMATION_CATEGORIES.includes(
      content.category
    ) ||
    !POLL_AUTOMATION_SPORTS.includes(content.sport)
  ) {
    reject("INVALID_PUBLICATION_CONTENT");
  }

  if (
    typeof content.question !== "string" ||
    content.question.trim().length < 5 ||
    content.question.length > limits.maxQuestionLength ||
    content.question !== content.question.trim() ||
    !normalizePollText(content.question)
  ) {
    reject("INVALID_PUBLICATION_QUESTION");
  }

  if (
    content.description !== undefined &&
    (
      typeof content.description !== "string" ||
      content.description.length >
        limits.maxDescriptionLength
    )
  ) {
    reject("INVALID_PUBLICATION_DESCRIPTION");
  }

  if (
    !Array.isArray(content.options) ||
    content.options.length < limits.minOptions ||
    content.options.length > limits.maxOptions ||
    content.options.some(
      option =>
        typeof option !== "string" ||
        !option.trim() ||
        option !== option.trim() ||
        option.length > limits.maxOptionLength ||
        !normalizePollText(option)
    )
  ) {
    reject("INVALID_PUBLICATION_OPTIONS");
  }

  const normalized = content.options.map(
    normalizePollText
  );

  if (
    new Set(normalized).size !== normalized.length
  ) {
    reject("DUPLICATE_PUBLICATION_OPTIONS");
  }

  if (!Array.isArray(content.sources)) {
    reject("INVALID_PUBLICATION_SOURCES");
  }
}

function assertPublicationImage(
  image: PollImageManifest | null,
  required: boolean
): void {
  if (!required) {
    if (image !== null) {
      reject("UNEXPECTED_PUBLICATION_IMAGE");
    }
    return;
  }

  if (
    !image ||
    image.verified !== true ||
    ![
      "INTERNAL_GRAPHIC",
      "GENERATIVE_IMAGE",
      "REAL_IMAGE",
    ].includes(image.source) ||
    image.width !== POLL_IMAGE_CONFIG.width ||
    image.height !== POLL_IMAGE_CONFIG.height ||
    !Number.isSafeInteger(image.bytes) ||
    image.bytes <= 0 ||
    image.bytes > POLL_IMAGE_CONFIG.maxBytes ||
    typeof image.imageUrl !== "string"
  ) {
    reject("INVALID_PUBLICATION_IMAGE");
  }

  if (
    image.imageAttribution !== undefined &&
    (
      typeof image.imageAttribution !== "string" ||
      image.imageAttribution.length > 2000
    )
  ) {
    reject("INVALID_IMAGE_ATTRIBUTION");
  }

  const validUrl =
    /^https:\/\/www\.sportyfanz\.com\/uploads\/sportyfanz\/polls\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|png|webp)$/;

  if (!validUrl.test(image.imageUrl)) {
    reject("INVALID_PUBLICATION_IMAGE_URL");
  }
}

type CurrentSettings =
  PollAutomationSettingsSnapshot;

type LockedJob = {
  jobKey: string;
  category: PollAutomationCategory;
  scheduleDate: string;
  settingsRevision: number;
  settingsSnapshot: string;
  generatedContent: string | null;
  verificationData: string | null;
  imageManifest: string | null;
  eventCandidateId: number | null;
  sport: string | null;
  fixtureProvider: string | null;
  fixtureId: string | null;
  competitionId: string | null;
};

export async function publishGeneratedPoll(
  job: PollGenerationJob,
  content: GeneratedPollContent,
  verification: PollContentVerificationResult,
  image: PollImageManifest | null
) {
  if (!isPollAutomationEnabled()) {
    reject("AUTOMATION_DISABLED");
  }

  assertPublicationContent(content);

  const fingerprint =
    createPollContentFingerprint(content);

  if (
    !verification ||
    verification.verified !== true ||
    verification.contentFingerprint !== createPollVerificationFingerprint(content) ||
    typeof verification.verificationMethod !== "string" ||
    !verification.verificationMethod.trim() ||
    typeof verification.evidenceData !== "string" ||
    !verification.evidenceData.trim() ||
    typeof verification.verificationData !== "string" ||
    !verification.verificationData.trim() ||
    verification.rejectionCode
  ) {
    reject("PUBLICATION_VERIFICATION_REQUIRED");
  }

  const client =
    await getDiscoveryPool().connect();

  try {
    await client.query("BEGIN");

    // Independent Polls publication lock.
    // Serialize automated publications.
    await client.query(`
      SELECT pg_advisory_xact_lock(74924, 12005)
    `);

    const existing = await client.query<{
      id: number;
      pollId: number;
    }>(`
      SELECT "id", "pollId"
      FROM public.poll_automation_publications
      WHERE "jobId" = $1
    `, [job.id]);

    if (existing.rows[0]) {
      await client.query("COMMIT");

      return {
        published: true as const,
        alreadyPublished: true,
        publicationId: existing.rows[0].id,
        pollId: existing.rows[0].pollId,
      };
    }

    // Apply current editorial requirements only
    // to new publications.
    if (
      getPollEditorialRejections(content).length > 0
    ) {
      reject("PUBLICATION_EDITORIAL_POLICY_FAILED");
    }

    // Preserve idempotent publication recovery.
    // New publications must pass the current
    // match eligibility check at this boundary.
    await assertFreshPollMatch(
      content,
      verification
    );

    const settingsResult =
      await client.query<CurrentSettings>(`
        SELECT *
        FROM public.poll_automation_settings
        WHERE "settingsKey" = $1
        FOR UPDATE
      `, [POLL_SETTINGS_KEY]);

    const settings = settingsResult.rows[0];

    if (!settings || settings.enabled !== true) {
      reject("AUTOMATION_DISABLED");
    }

    if (
      settings.timezone !== "Africa/Lagos" ||
      settings.publicationHours !== 24 ||
      settings.pointsReward !== 2
    ) {
      reject("INVALID_PUBLICATION_SETTINGS");
    }

    const locked =
      await client.query<LockedJob>(`
        SELECT
          "jobKey",
          "category",
          "scheduleDate",
          "settingsRevision",
          "settingsSnapshot",
          "generatedContent",
          "verificationData",
          "imageManifest",
          "eventCandidateId",
          "sport",
          "fixtureProvider",
          "fixtureId",
          "competitionId"
        FROM public.poll_generation_jobs
        WHERE "id" = $1
          AND "lockToken" = $2
          AND "status" = 'RUNNING'
          AND "stage" = 'READY'
          AND "lockExpiresAt" > clock_timestamp()
          AND "startsAt" <= clock_timestamp()
          AND "expiresAt" > clock_timestamp()
        FOR UPDATE
      `, [job.id, job.lockToken]);

    const current = locked.rows[0];

    if (!current) {
      reject("PUBLICATION_LEASE_OR_WINDOW_INVALID");
    }

    if (
      current.jobKey !== job.jobKey ||
      current.category !== content.category ||
      current.settingsSnapshot !== job.settingsSnapshot ||
      current.generatedContent !== JSON.stringify(content) ||
      current.verificationData !== JSON.stringify(verification) ||
      current.imageManifest !== JSON.stringify(image)
    ) {
      reject("PUBLICATION_CHECKPOINT_MISMATCH");
    }

    let snapshot: PollAutomationSettingsSnapshot;

    try {
      snapshot = JSON.parse(current.settingsSnapshot);
    } catch {
      reject("INVALID_PUBLICATION_SNAPSHOT");
    }

    if (
      !snapshot ||
      snapshot.enabled !== true ||
      snapshot.revision !== current.settingsRevision ||
      snapshot.timezone !== "Africa/Lagos" ||
      snapshot.publicationHours !== 24 ||
      snapshot.pointsReward !== 2 ||
      typeof snapshot.generateImages !== "boolean" ||
      !Array.isArray(snapshot.sports) ||
      !snapshot.sports.includes(content.sport)
    ) {
      reject("INVALID_PUBLICATION_SNAPSHOT");
    }

    // Reject content for sports disabled since scheduling.
    const currentSportsRaw: unknown = settings.sports;

    let currentSports: unknown;

    try {
      currentSports =
        typeof currentSportsRaw === "string"
          ? JSON.parse(currentSportsRaw)
          : currentSportsRaw;
    } catch {
      reject("INVALID_PUBLICATION_SPORTS");
    }

    if (
      !Array.isArray(currentSports) ||
      !currentSports.includes(content.sport)
    ) {
      reject("PUBLICATION_SPORT_DISABLED");
    }

    if (
      typeof settings.generateImages !== "boolean" ||
      settings.generateImages !== snapshot.generateImages
    ) {
      reject("PUBLICATION_IMAGE_SETTINGS_CHANGED");
    }

    assertPublicationImage(
      image,
      snapshot.generateImages
    );

    if (image) {
      assertRealPollImagePublication(
        image,
        content,
        verification
      );
    }

    if (
      current.sport !== null &&
      current.sport !== content.sport
    ) {
      reject("PUBLICATION_SPORT_MISMATCH");
    }

    const matchCategory = [
      "PRE_MATCH",
      "LIVE_MATCH",
      "POST_MATCH",
    ].includes(content.category);

    if (matchCategory) {
      if (
        !content.fixture ||
        !current.fixtureId ||
        !current.fixtureProvider ||
        content.fixture.sport !== content.sport ||
        content.fixture.fixtureId !== current.fixtureId ||
        content.fixture.fixtureProvider !==
          current.fixtureProvider ||
        (content.fixture.competitionId ?? null) !==
          current.competitionId
      ) {
        reject("PUBLICATION_FIXTURE_MISMATCH");
      }
    } else if (
      content.fixture ||
      current.fixtureId !== null ||
      current.fixtureProvider !== null
    ) {
      reject("UNEXPECTED_PUBLICATION_FIXTURE");
    }

    let verifiedRequest: PollGenerationRequest;

    try {
      const evidence = JSON.parse(
        verification.evidenceData
      );

      verifiedRequest = {
        category: evidence.category,
        scheduledEditorial:
          evidence.scheduledEditorial ?? undefined,
        sports: evidence.sports,
        matchEvidence: evidence.match ?? undefined,
        sources: evidence.sources,
        excludedQuestions: [],
      };

      if (
        !Array.isArray(verifiedRequest.sports) ||
        !verifiedRequest.sports.every(
          sport => snapshot.sports.includes(sport)
        )
      ) {
        reject("PUBLICATION_EVIDENCE_SPORT_MISMATCH");
      }

      assertPollVerificationEvidence(
        content,
        verification,
        verifiedRequest
      );
    } catch {
      reject("PUBLICATION_EVIDENCE_INVALID");
    }

    if (content.category === "SCHEDULED") {
      const slotCheck = await client.query(`
        SELECT "id"
        FROM public.poll_generation_jobs
        WHERE "id" = $1
          AND "scheduleSlot" = $2
          AND "lockToken" = $3
      `, [
        job.id,
        job.scheduleSlot,
        job.lockToken,
      ]);

      if (slotCheck.rowCount !== 1) {
        reject("PUBLICATION_SCHEDULE_SLOT_MISMATCH");
      }

      if (
        current.eventCandidateId !== null ||
        verifiedRequest.matchEvidence ||
        JSON.stringify(
          verifiedRequest.scheduledEditorial
        ) !== JSON.stringify(
          getScheduledPollEditorialAssignment(
            job.scheduleSlot
          )
        )
      ) {
        reject("UNEXPECTED_EVENT_CANDIDATE");
      }
    } else {
      if (current.eventCandidateId === null) {
        reject("EVENT_CANDIDATE_REQUIRED");
      }

      const event = await client.query<{
        id: number;
        evidenceData: string;
        evidenceFingerprint: string;
      }>(`
        SELECT
          "id",
          "evidenceData",
          "evidenceFingerprint"
        FROM public.poll_event_candidates
        WHERE "id" = $1
          AND "category" = $2
          AND "status" = 'QUEUED'
          AND "expiresAt" > clock_timestamp()
          AND "sport" IS NOT DISTINCT FROM $3::text
          AND "fixtureProvider"
            IS NOT DISTINCT FROM $4::text
          AND "fixtureId"
            IS NOT DISTINCT FROM $5::text
          AND "competitionId"
            IS NOT DISTINCT FROM $6::text
        FOR UPDATE
      `, [
        current.eventCandidateId,
        current.category,
        current.sport,
        current.fixtureProvider,
        current.fixtureId,
        current.competitionId,
      ]);

      if (event.rowCount !== 1) {
        reject("EVENT_CANDIDATE_INVALID_OR_EXPIRED");
      }

      assertStoredPollEventEvidence(
        verifiedRequest,
        event.rows[0].evidenceData,
        event.rows[0].evidenceFingerprint
      );
    }

    // Require a persisted verification record matching
    // the exact current content fingerprint.
    const verified = await client.query(`
      SELECT "id"
      FROM public.poll_content_verifications
      WHERE "jobId" = $1
        AND "contentFingerprint" = $2
        AND "verified" = true
        AND "verificationMethod" = $3
        AND "evidenceData" = $4
        AND "verificationData" = $5
        AND "rejectionCode" IS NULL
        AND "verifierModel"
          IS NOT DISTINCT FROM $6::text
      FOR UPDATE
    `, [
      job.id,
      verification.contentFingerprint,
      verification.verificationMethod,
      verification.evidenceData,
      verification.verificationData,
      verification.verifierModel ?? null,
    ]);

    if (verified.rowCount !== 1) {
      reject("PERSISTED_VERIFICATION_REQUIRED");
    }

    // Prevent the same article from being published
    // by concurrent scheduled and breaking news jobs.
    if (
      content.sources.length > 0 &&
      (
        content.category === "SCHEDULED" ||
        content.category === "BREAKING_NEWS"
      )
    ) {
      const usedUrls =
        await getUsedNewsUrls(client);

      if (
        content.sources.some(source =>
          usedUrls.has(
            canonicalNewsUrl(source.url)
          )
        )
      ) {
        reject("DUPLICATE_PUBLICATION_NEWS_SOURCE");
      }
    }

    // Recheck recent lexical duplicates while
    // holding the automated publication lock.
    const recentDuplicate =
      await checkPollDuplicate(content, client);

    if (recentDuplicate.duplicate) {
      reject("DUPLICATE_PUBLICATION_CONTENT");
    }

    // Prevent repeat publication of the same content.
    const duplicate = await client.query(`
      SELECT "id"
      FROM public.poll_automation_publications
      WHERE "contentFingerprint" = $1
      LIMIT 1
    `, [fingerprint]);

    if (duplicate.rowCount) {
      reject("DUPLICATE_PUBLICATION_FINGERPRINT");
    }

    // Check recent manual and automatic questions.
    // A changed option order must not bypass this check.
    const historical =
      await client.query<{ question: string }>(`
        SELECT "question"
        FROM public.polls
        ORDER BY "id" DESC
        LIMIT 10000
      `);

    const normalizedQuestion =
      normalizePollText(content.question);

    if (
      historical.rows.some(
        row =>
          normalizePollText(row.question) ===
            normalizedQuestion
      )
    ) {
      reject("DUPLICATE_POLL_QUESTION");
    }

    // Use database time consistently for publication,
    // voting deadline and Lagos daily accounting.
    const clock = await client.query<{
      publishedAt: string;
      publicationDate: string;
      endsAt: string;
    }>(`
      WITH stamp AS (
        SELECT clock_timestamp() AS ts
      )
      SELECT
        ts::text AS "publishedAt",
        to_char(
          ts AT TIME ZONE 'Africa/Lagos',
          'YYYY-MM-DD'
        ) AS "publicationDate",
        (ts + INTERVAL '24 hours')::text AS "endsAt"
      FROM stamp
    `);

    const time = clock.rows[0];

    if (time.publicationDate !== current.scheduleDate) {
      reject("PUBLICATION_DATE_MISMATCH");
    }

    const field =
      CATEGORY_LIMIT_FIELDS[content.category];

    const currentLimit = settings[field];
    const snapshotLimit = snapshot[field];
    const hardLimit = POLL_AUTOMATION_LIMITS[field];

    if (
      !Number.isSafeInteger(currentLimit) ||
      !Number.isSafeInteger(snapshotLimit) ||
      currentLimit < 0 ||
      snapshotLimit < 0 ||
      currentLimit > hardLimit ||
      snapshotLimit > hardLimit
    ) {
      reject("INVALID_PUBLICATION_CATEGORY_LIMIT");
    }

    const categoryLimit = Math.min(
      currentLimit,
      snapshotLimit,
      hardLimit
    );

    const usage = await client.query<{
      total: number;
      categoryTotal: number;
    }>(`
      SELECT
        COUNT(*)::integer AS "total",
        COUNT(*) FILTER (
          WHERE "category" = $2
        )::integer AS "categoryTotal"
      FROM public.poll_automation_publications
      WHERE "publicationDate" = $1
    `, [
      time.publicationDate,
      content.category,
    ]);

    if (
      usage.rows[0].total >=
        POLL_AUTOMATION_LIMITS.totalPollsPerDay ||
      usage.rows[0].categoryTotal >= categoryLimit
    ) {
      reject("DAILY_PUBLICATION_LIMIT_REACHED");
    }

    // Create the poll and all options atomically.
    const inserted =
      await client.query<{ id: number }>(`
        INSERT INTO public.polls (
          "question",
          "description",
          "imageUrl",
          "imageAttribution",
          "source",
          "category",
          "sport",
          "fixtureProvider",
          "fixtureId",
          "competitionId",
          "status",
          "pointsReward",
          "startsAt",
          "endsAt",
          "publishedAt",
          "updatedAt"
        )
        VALUES (
          $1, $2, $3, $4, $5, $6,
          $7, $8, $9, $10,
          'ACTIVE', 2,
          $11::timestamptz,
          $12::timestamptz,
          $11::timestamptz,
          NOW()
        )
        RETURNING "id"
      `, [
        content.question,
        content.description?.trim() || null,
        image?.imageUrl ?? null,
        image?.imageAttribution ?? null,
        content.source,
        content.category,
        content.sport,
        current.fixtureProvider,
        current.fixtureId,
        current.competitionId,
        time.publishedAt,
        time.endsAt,
      ]);

    const pollId = inserted.rows[0].id;

    for (const label of content.options) {
      await client.query(`
        INSERT INTO public.poll_options (
          "pollId", "label"
        )
        VALUES ($1, $2)
      `, [pollId, label]);
    }

    const publication =
      await client.query<{ id: number }>(`
        INSERT INTO
          public.poll_automation_publications (
            "jobId",
            "pollId",
            "publicationKey",
            "contentFingerprint",
            "category",
            "publicationDate",
            "publishedAt"
          )
        VALUES (
          $1, $2, $3, $4, $5, $6,
          $7::timestamptz
        )
        RETURNING "id"
      `, [
        job.id,
        pollId,
        current.jobKey,
        fingerprint,
        content.category,
        time.publicationDate,
        time.publishedAt,
      ]);

    if (current.eventCandidateId !== null) {
      const updatedEvent = await client.query(`
        UPDATE public.poll_event_candidates
        SET
          "status" = 'PUBLISHED',
          "updatedAt" = NOW()
        WHERE "id" = $1
          AND "status" = 'QUEUED'
          AND "expiresAt" > clock_timestamp()
      `, [current.eventCandidateId]);

      if (updatedEvent.rowCount !== 1) {
        reject("EVENT_PUBLICATION_REJECTED");
      }
    }

    const completed = await client.query(`
      UPDATE public.poll_generation_jobs
      SET
        "status" = 'COMPLETED',
        "stage" = 'PUBLISHED',
        "completedAt" = clock_timestamp(),
        "lockToken" = NULL,
        "lockExpiresAt" = NULL,
        "heartbeatAt" = NULL,
        "nextRetryAt" = NULL,
        "lastErrorCode" = NULL,
        "updatedAt" = NOW()
      WHERE "id" = $1
        AND "lockToken" = $2
        AND "status" = 'RUNNING'
        AND "stage" = 'READY'
        AND "lockExpiresAt" > clock_timestamp()
        AND "expiresAt" > clock_timestamp()
        AND to_char(
          clock_timestamp() AT TIME ZONE 'Africa/Lagos',
          'YYYY-MM-DD'
        ) = $3
    `, [
      job.id,
      job.lockToken,
      time.publicationDate,
    ]);

    if (completed.rowCount !== 1) {
      reject("PUBLICATION_COMPLETION_REJECTED");
    }

    await client.query("COMMIT");

    return {
      published: true as const,
      alreadyPublished: false,
      publicationId: publication.rows[0].id,
      pollId,
    };

  } catch (error) {
    await client.query("ROLLBACK")
      .catch(() => {});

    throw error;

  } finally {
    client.release();
  }
}
