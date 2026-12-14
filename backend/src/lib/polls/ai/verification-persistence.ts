import "server-only";

import { createHash } from "node:crypto";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import {
  isPollAutomationEnabled,
} from "./config";

import {
  POLL_SETTINGS_KEY,
  validatePollSettings,
  type PollAutomationSettings,
} from "./settings-service";

import {
  PollJobError,
  type PollGenerationJob,
} from "./job-service";

import {
  createPollVerificationFingerprint,
} from "./content-fingerprint";

import {
  validateGeneratedPoll,
} from "./poll-validator";

import {
  getScheduledPollEditorialAssignment,
} from "./scheduled-editorial-policy";

import type {
  GeneratedPollContent,
  PollGenerationRequest,
  PollContentVerificationResult,
} from "./types";

const METHOD =
  "POLL_AI_EDITORIAL_VERIFICATION_V2";

const REQUIRED_CHECKS = [
  "factualPremisesSupported",
  "opinionBased",
  "neutralOptions",
  "distinctOptions",
  "appropriateContent",
  "relevantToSport",
  "eventContextSupported",
  "editorialTopicSupported",
  "suitableFor24Hours",
  "substantiallyUnique",
  "imagePromptAppropriate",
] as const;

function reject(code: string): never {
  throw new PollJobError(code);
}

function sha256(value: string): string {
  return createHash("sha256")
    .update(value)
    .digest("hex");
}

function parseRecord(
  value: string
): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(value);

    if (
      !parsed ||
      typeof parsed !== "object" ||
      Array.isArray(parsed)
    ) {
      reject("INVALID_VERIFICATION_RECORD");
    }

    return parsed as Record<string, unknown>;
  } catch {
    reject("INVALID_VERIFICATION_RECORD");
  }
}

export function assertPollVerificationEvidence(
  content: GeneratedPollContent,
  verification: PollContentVerificationResult,
  request: PollGenerationRequest
): void {
  validateGeneratedPoll(content, request);

  if (
    verification.contentFingerprint !==
      createPollVerificationFingerprint(content) ||
    verification.verificationMethod !== METHOD ||
    typeof verification.verified !== "boolean" ||
    typeof verification.evidenceData !== "string" ||
    typeof verification.verificationData !== "string" ||
    verification.evidenceData.length > 100000 ||
    verification.verificationData.length > 100000
  ) {
    reject("INVALID_POLL_VERIFICATION");
  }

  const expectedEvidence = JSON.stringify({
    version: 2,
    category: request.category,
    scheduledEditorial:
      request.scheduledEditorial ?? null,
    sports: request.sports,
    match: request.matchEvidence ?? null,
    sources: request.sources,
  });

  if (
    verification.evidenceData !== expectedEvidence
  ) {
    reject("VERIFICATION_EVIDENCE_MISMATCH");
  }

  const result = parseRecord(
    verification.verificationData
  );

  if (verification.verified) {
    const checks = result.checks;

    if (
      !checks ||
      typeof checks !== "object" ||
      Array.isArray(checks) ||
      !REQUIRED_CHECKS.every(
        field =>
          (checks as Record<string, unknown>)[field]
            === true
      ) ||
      result.version !== (
        content.imageSelection === undefined
          ? 1
          : 2
      ) ||
      (
        content.imageSelection !== undefined &&
        typeof result.imageSubjectsApproved !== "boolean"
      ) ||
      (
        content.imageSelection?.mode === "GENERAL_SPORT" &&
        result.imageSubjectsApproved === true
      ) ||
      !Array.isArray(result.failedChecks) ||
      result.failedChecks.length !== 0 ||
      typeof result.reason !== "string" ||
      !result.reason.trim() ||
      verification.rejectionCode ||
      typeof verification.verifierModel !== "string" ||
      !/^gemini-[a-z0-9][a-z0-9.-]{0,100}$/i
        .test(verification.verifierModel)
    ) {
      reject("INCOMPLETE_POLL_VERIFICATION");
    }
  } else if (
    typeof verification.rejectionCode !== "string" ||
    !/^[A-Z0-9_]{1,100}$/
      .test(verification.rejectionCode)
  ) {
    reject("VERIFICATION_REJECTION_CODE_REQUIRED");
  }
}

export function assertStoredPollEventEvidence(
  request: PollGenerationRequest,
  evidenceData: string,
  evidenceFingerprint: string
): void {
  if (
    sha256(evidenceData) !== evidenceFingerprint
  ) {
    reject("EVENT_EVIDENCE_FINGERPRINT_MISMATCH");
  }

  const stored = parseRecord(evidenceData);

  if (request.category === "BREAKING_NEWS") {
    if (
      request.matchEvidence ||
      request.sources.length !== 1
    ) {
      reject("INVALID_NEWS_VERIFICATION_EVIDENCE");
    }

    const source = request.sources[0];

    if (
      source.url !== stored.url ||
      source.title !== stored.title ||
      source.excerpt !== stored.excerpt ||
      source.retrievedAt !== stored.retrievedAt
    ) {
      reject("NEWS_EVENT_EVIDENCE_MISMATCH");
    }

    return;
  }

  if (
    !request.matchEvidence ||
    JSON.stringify(request.matchEvidence) !==
      JSON.stringify(stored) ||
    request.sources.length !== 0
  ) {
    reject("MATCH_EVENT_EVIDENCE_MISMATCH");
  }
}

export async function persistPollVerification(
  job: PollGenerationJob,
  content: GeneratedPollContent,
  request: PollGenerationRequest,
  verification: PollContentVerificationResult
): Promise<void> {
  if (!isPollAutomationEnabled()) {
    reject("AUTOMATION_DISABLED");
  }

  assertPollVerificationEvidence(
    content,
    verification,
    request
  );

  const client =
    await getDiscoveryPool().connect();

  try {
    await client.query("BEGIN");

    // Preserve settings -> job -> event lock order.
    const settingsResult =
      await client.query<PollAutomationSettings>(`
        SELECT *
        FROM public.poll_automation_settings
        WHERE "settingsKey" = $1
        FOR UPDATE
      `, [POLL_SETTINGS_KEY]);

    const rawSettings = settingsResult.rows[0];

    if (!rawSettings) {
      reject("POLL_SETTINGS_NOT_FOUND");
    }

    const settings =
      validatePollSettings(rawSettings);

    if (
      !settings.enabled ||
      !settings.sports.includes(content.sport)
    ) {
      reject("AUTOMATION_OR_SPORT_DISABLED");
    }

    const locked =
      await client.query<{
        category: string;
        settingsSnapshot: string;
        settingsRevision: number;
        generatedContent: string | null;
        verificationData: string | null;
        eventCandidateId: number | null;
        sport: string | null;
        fixtureProvider: string | null;
        fixtureId: string | null;
        competitionId: string | null;
      }>(`
        SELECT
          "category",
          "settingsSnapshot",
          "settingsRevision",
          "generatedContent",
          "verificationData",
          "eventCandidateId",
          "sport",
          "fixtureProvider",
          "fixtureId",
          "competitionId"
        FROM public.poll_generation_jobs
        WHERE "id" = $1
          AND "lockToken" = $2
          AND "status" = 'RUNNING'
          AND "stage" = 'VERIFYING'
          AND "lockExpiresAt" > clock_timestamp()
          AND "expiresAt" > clock_timestamp()
          AND "imageManifest" IS NULL
        FOR UPDATE
      `, [job.id, job.lockToken]);

    const current = locked.rows[0];

    if (!current) {
      reject("VERIFICATION_JOB_LEASE_INVALID");
    }

    if (
      current.category !== content.category ||
      current.settingsSnapshot !==
        job.settingsSnapshot ||
      current.generatedContent !==
        JSON.stringify(content) ||
      (
        current.sport !== null &&
        current.sport !== content.sport
      )
    ) {
      reject("VERIFICATION_CHECKPOINT_MISMATCH");
    }

    const snapshot = parseRecord(
      current.settingsSnapshot
    );

    if (
      snapshot.enabled !== true ||
      snapshot.revision !== current.settingsRevision ||
      !Array.isArray(snapshot.sports) ||
      !snapshot.sports.includes(content.sport) ||
      request.sports.length === 0 ||
      !request.sports.every(
        sport =>
          (snapshot.sports as unknown[])
            .includes(sport)
      )
    ) {
      reject("VERIFICATION_SETTINGS_MISMATCH");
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
        reject("VERIFICATION_SCHEDULE_SLOT_MISMATCH");
      }

      if (
        current.eventCandidateId !== null ||
        request.matchEvidence ||
        JSON.stringify(request.scheduledEditorial) !==
          JSON.stringify(
            getScheduledPollEditorialAssignment(
              job.scheduleSlot
            )
          )
      ) {
        reject("UNEXPECTED_SCHEDULED_EVIDENCE");
      }
    } else {
      if (current.eventCandidateId === null) {
        reject("EVENT_CANDIDATE_REQUIRED");
      }

      const event =
        await client.query<{
          evidenceData: string;
          evidenceFingerprint: string;
        }>(`
          SELECT
            "evidenceData",
            "evidenceFingerprint"
          FROM public.poll_event_candidates
          WHERE "id" = $1
            AND "category" = $2
            AND "status" = 'QUEUED'
            AND "expiresAt" > clock_timestamp()
            AND "sport"
              IS NOT DISTINCT FROM $3::text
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
        reject("VERIFICATION_EVENT_INVALID");
      }

      assertStoredPollEventEvidence(
        request,
        event.rows[0].evidenceData,
        event.rows[0].evidenceFingerprint
      );
    }

    const saved = await client.query(`
      INSERT INTO public.poll_content_verifications (
        "jobId",
        "contentFingerprint",
        "verified",
        "verificationMethod",
        "evidenceData",
        "verificationData",
        "rejectionCode",
        "verifierModel"
      )
      VALUES (
        $1, $2, $3, $4,
        $5, $6, $7, $8
      )
      ON CONFLICT (
        "jobId",
        "contentFingerprint"
      ) DO NOTHING
    `, [
      job.id,
      verification.contentFingerprint,
      verification.verified,
      verification.verificationMethod,
      verification.evidenceData,
      verification.verificationData,
      verification.rejectionCode ?? null,
      verification.verifierModel ?? null,
    ]);

    if (saved.rowCount !== 1) {
      // Existing verification records are immutable.
      // Permit only an identical idempotent retry.
      const existing = await client.query(`
        SELECT "id"
        FROM public.poll_content_verifications
        WHERE "jobId" = $1
          AND "contentFingerprint" = $2
          AND "verified" = $3
          AND "verificationMethod" = $4
          AND "evidenceData" = $5
          AND "verificationData" = $6
          AND "rejectionCode"
            IS NOT DISTINCT FROM $7::text
          AND "verifierModel"
            IS NOT DISTINCT FROM $8::text
        FOR UPDATE
      `, [
        job.id,
        verification.contentFingerprint,
        verification.verified,
        verification.verificationMethod,
        verification.evidenceData,
        verification.verificationData,
        verification.rejectionCode ?? null,
        verification.verifierModel ?? null,
      ]);

      if (existing.rowCount !== 1) {
        reject("VERIFICATION_RECORD_CONFLICT");
      }
    }

    const checkpoint = await client.query(`
      UPDATE public.poll_generation_jobs
      SET
        "verificationData" = $3,
        "stage" = CASE
          WHEN $4::boolean
            THEN 'GENERATING_IMAGE'
          ELSE 'VERIFYING'
        END,
        "heartbeatAt" = clock_timestamp(),
        "updatedAt" = NOW()
      WHERE "id" = $1
        AND "lockToken" = $2
        AND "status" = 'RUNNING'
        AND "stage" = 'VERIFYING'
        AND "lockExpiresAt" > clock_timestamp()
        AND "expiresAt" > clock_timestamp()
        AND (
          "verificationData" IS NULL OR
          "verificationData" = $3
        )
    `, [
      job.id,
      job.lockToken,
      JSON.stringify(verification),
      verification.verified,
    ]);

    if (checkpoint.rowCount !== 1) {
      reject("VERIFICATION_CHECKPOINT_REJECTED");
    }

    await client.query("COMMIT");

  } catch (error) {
    await client.query("ROLLBACK")
      .catch(() => {});

    throw error;

  } finally {
    client.release();
  }
}
