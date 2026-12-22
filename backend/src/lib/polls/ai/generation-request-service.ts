import "server-only";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import {
  POLL_AUTOMATION_SPORTS,
} from "./config";

import {
  getPollAutomationSettings,
} from "./settings-service";

import {
  PollJobError,
  renewPollJobLease,
  type PollGenerationJob,
} from "./job-service";

import {
  getRecentPollContent,
} from "./duplicate-checker";

import {
  getScheduledPollEditorialAssignment,
} from "./scheduled-editorial-policy";

import {
  selectScheduledPollNews,
} from "./scheduled-news-service";

import {
  assertStoredPollEventEvidence,
} from "./verification-persistence";

import type {
  PollAutomationSettingsSnapshot,
  PollGenerationRequest,
  PollAutomationSport,
  PollMatchEvidence,
  PollEvidenceSource,
} from "./types";

export async function buildPollGenerationRequest(
  job: PollGenerationJob
): Promise<PollGenerationRequest> {
  await renewPollJobLease(job);

  const snapshot =
    JSON.parse(job.settingsSnapshot) as PollAutomationSettingsSnapshot;

  const settings =
    await getPollAutomationSettings();

  if (
    !snapshot ||
    snapshot.enabled !== true ||
    snapshot.revision !== job.settingsRevision ||
    !Array.isArray(snapshot.sports) ||
    !settings.enabled
  ) {
    throw new PollJobError(
      "INVALID_GENERATION_SETTINGS"
    );
  }

  let sports = snapshot.sports.filter(
    sport =>
      POLL_AUTOMATION_SPORTS.includes(sport) &&
      settings.sports.includes(sport)
  );

  if (job.sport !== null) {
    sports = sports.filter(
      sport => sport === job.sport
    );
  }

  if (!sports.length) {
    throw new PollJobError(
      "NO_ENABLED_POLL_SPORT"
    );
  }

  const recent =
    await getRecentPollContent();

  const excludedQuestions =
    recent.map(item => item.question);

  const request: PollGenerationRequest = {
    category: job.category,
    sports,
    excludedQuestions,
    sources: [],
  };

  if (job.category === "SCHEDULED") {
    if (
      job.eventCandidateId !== null ||
      job.fixtureId !== null ||
      job.fixtureProvider !== null
    ) {
      throw new PollJobError(
        "UNEXPECTED_SCHEDULED_EVENT"
      );
    }

    request.scheduledEditorial =
      getScheduledPollEditorialAssignment(
        job.scheduleSlot
      );

    // Recover the original evidence after generation.
    // Do not select a different article during verification.
    if (
      job.stage === "VALIDATING" ||
      job.stage === "VERIFYING"
    ) {
      if (!job.generatedContent) {
        throw new PollJobError(
          "GENERATED_CONTENT_REQUIRED"
        );
      }

      const saved =
        JSON.parse(job.generatedContent);

      if (
        saved.category !== "SCHEDULED" ||
        !sports.includes(saved.sport) ||
        !Array.isArray(saved.sources)
      ) {
        throw new PollJobError(
          "INVALID_SCHEDULED_CHECKPOINT"
        );
      }

      if (
        request.scheduledEditorial.requiresNewsEvidence
      ) {
        if (saved.sources.length !== 1) {
          throw new PollJobError(
            "SCHEDULED_NEWS_EVIDENCE_REQUIRED"
          );
        }

        request.sports = [saved.sport];
        request.sources = saved.sources;

        return request;
      }

      if (saved.sources.length !== 0) {
        throw new PollJobError(
          "UNEXPECTED_SCHEDULED_EVIDENCE"
        );
      }
    }

    if (
      request.scheduledEditorial.requiresNewsEvidence
    ) {
      const selected =
        await selectScheduledPollNews(
          sports,
          snapshot.footballPriority &&
            settings.footballPriority
        );

      if (!selected) {
        throw new PollJobError(
          "SCHEDULED_NEWS_UNAVAILABLE"
        );
      }

      request.sports = [selected.sport];
      request.sources = [selected.source];

      return request;
    }

    // Rotate sport order for scheduled polls.
    const offset =
      (Math.max(1, job.scheduleSlot) - 1) %
      sports.length;

    request.sports = [
      ...sports.slice(offset),
      ...sports.slice(0, offset),
    ];

    return request;
  }

  if (job.eventCandidateId === null) {
    throw new PollJobError(
      "EVENT_CANDIDATE_REQUIRED"
    );
  }

  const event =
    await getDiscoveryPool().query<{
      evidenceData: string;
      evidenceFingerprint: string;
      sport: PollAutomationSport;
    }>(`
      SELECT
        "evidenceData",
        "evidenceFingerprint",
        "sport"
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
    `, [
      job.eventCandidateId,
      job.category,
      job.sport,
      job.fixtureProvider,
      job.fixtureId,
      job.competitionId,
    ]);

  const candidate = event.rows[0];

  if (
    !candidate ||
    !sports.includes(candidate.sport)
  ) {
    throw new PollJobError(
      "POLL_EVENT_UNAVAILABLE"
    );
  }

  const evidence =
    JSON.parse(candidate.evidenceData);

  request.sports = [candidate.sport];

  if (job.category === "BREAKING_NEWS") {
    const source: PollEvidenceSource = {
      url: evidence.url,
      title: evidence.title,
      retrievedAt: evidence.retrievedAt,
      excerpt: evidence.excerpt,
    };

    request.sources = [source];

  } else {
    request.matchEvidence =
      evidence as PollMatchEvidence;
  }

  assertStoredPollEventEvidence(
    request,
    candidate.evidenceData,
    candidate.evidenceFingerprint
  );

  return request;
}
