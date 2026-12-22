import "server-only";

import { createHash } from "node:crypto";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import {
  isPollAutomationEnabled,
  POLL_AUTOMATION_SPORTS,
} from "./config";

import {
  ensurePollSettings,
  validatePollSettings,
  POLL_SETTINGS_KEY,
  type PollAutomationSettings,
} from "./settings-service";

import {
  calculatePollEventPriority,
} from "./match-priority-service";

import type {
  PollAutomationCategory,
  PollAutomationSport,
  PollMatchEvidence,
  PollEvidenceSource,
} from "./types";

export type PollEventCategory =
  Exclude<PollAutomationCategory, "SCHEDULED">;

export type PollEventInput = {
  category: PollEventCategory;
  sport: PollAutomationSport;
  eventType: string;
  eventAt: string;
  expiresAt: string;
  matchEvidence?: PollMatchEvidence;
  newsEvidence?: PollEvidenceSource;
};

export const POLL_EVENT_WINDOWS = {
  preMatchMinutes: 180,
  newsAgeMinutes: 180,
  matchEvidenceAgeMinutes: 5,
  liveCandidateMinutes: 15,
  postMatchCandidateMinutes: 30,
} as const;

function sha256(value: string): string {
  return createHash("sha256")
    .update(value)
    .digest("hex");
}

function validText(
  value: unknown,
  maximum: number
): value is string {
  return typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= maximum;
}

function timestamp(value: string): number {
  if (
    typeof value !== "string" ||
    !/(Z|[+-]\d{2}:\d{2})$/.test(value)
  ) {
    throw new Error("INVALID_EVENT_TIMESTAMP");
  }

  const time = Date.parse(value);

  if (!Number.isFinite(time)) {
    throw new Error("INVALID_EVENT_TIMESTAMP");
  }

  return time;
}

export function canonicalNewsUrl(value: string): string {
  const url = new URL(value);

  const trustedDomains = [
    "bbc.co.uk",
    "bbc.com",
    "skysports.com",
  ];

  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.port ||
    !trustedDomains.some(
      domain =>
        url.hostname === domain ||
        url.hostname.endsWith(`.${domain}`)
    )
  ) {
    throw new Error("UNTRUSTED_POLL_NEWS_SOURCE");
  }

  url.hash = "";

  for (const key of [...url.searchParams.keys()]) {
    if (
      key.startsWith("utm_") ||
      ["at_medium", "at_campaign", "ocid"]
        .includes(key)
    ) {
      url.searchParams.delete(key);
    }
  }

  url.searchParams.sort();

  return url.toString().replace(/\/$/, "");
}

function validateEvent(
  input: PollEventInput,
  now: number
) {
  if (
    !POLL_AUTOMATION_SPORTS.includes(input.sport) ||
    ![
      "BREAKING_NEWS",
      "PRE_MATCH",
      "LIVE_MATCH",
      "POST_MATCH",
    ].includes(input.category) ||
    !validText(input.eventType, 100)
  ) {
    throw new Error("INVALID_POLL_EVENT");
  }

  const eventAt = timestamp(input.eventAt);
  const expiresAt = timestamp(input.expiresAt);

  if (
    expiresAt <= now ||
    expiresAt > now + 3 * 60 * 60 * 1000
  ) {
    throw new Error("INVALID_POLL_EVENT_EXPIRY");
  }

  if (input.category === "BREAKING_NEWS") {
    const news = input.newsEvidence;

    if (
      !news ||
      input.matchEvidence ||
      !validText(news.title, 1000) ||
      !validText(news.excerpt, 5000) ||
      eventAt > now ||
      now - eventAt >
        POLL_EVENT_WINDOWS.newsAgeMinutes * 60000
    ) {
      throw new Error("INVALID_POLL_NEWS_EVIDENCE");
    }

    const retrievedAt = timestamp(news.retrievedAt);

    if (
      retrievedAt > now ||
      retrievedAt < eventAt ||
      now - retrievedAt > 15 * 60000 ||
      expiresAt >
        eventAt +
        POLL_EVENT_WINDOWS.newsAgeMinutes * 60000
    ) {
      throw new Error("STALE_POLL_NEWS_EVIDENCE");
    }

    const url = canonicalNewsUrl(news.url);

    return {
      eventKey: `poll:news:${sha256(url)}`,
      evidenceData: JSON.stringify({
        ...news,
        url,
        publishedAt: input.eventAt,
      }),
      fixtureProvider: null,
      fixtureId: null,
      competitionId: null,
      providerStatus: null,
    };
  }

  const match = input.matchEvidence;

  if (
    !match ||
    input.newsEvidence ||
    match.sport !== input.sport ||
    !validText(match.fixtureProvider, 100) ||
    !validText(match.fixtureId, 100) ||
    !validText(match.homeTeam, 200) ||
    !validText(match.awayTeam, 200) ||
    match.homeTeam === match.awayTeam ||
    !validText(match.providerStatus, 100)
  ) {
    throw new Error("INVALID_POLL_MATCH_EVIDENCE");
  }

  const observedAt = timestamp(match.observedAt);
  const kickoffAt = timestamp(match.kickoffAt);

  if (
    observedAt > now ||
    now - observedAt >
      POLL_EVENT_WINDOWS.matchEvidenceAgeMinutes *
      60000
  ) {
    throw new Error("STALE_POLL_MATCH_EVIDENCE");
  }

  if (input.category === "PRE_MATCH") {
    if (
      match.status !== "SCHEDULED" ||
      kickoffAt <= now ||
      kickoffAt - now >
        POLL_EVENT_WINDOWS.preMatchMinutes * 60000 ||
      expiresAt > kickoffAt ||
      eventAt !== kickoffAt
    ) {
      throw new Error("INVALID_PRE_MATCH_EVENT");
    }
  }

  if (input.category === "LIVE_MATCH") {
    if (
      !["LIVE", "HALF_TIME"].includes(match.status) ||
      kickoffAt > now ||
      eventAt !== observedAt ||
      expiresAt >
        observedAt +
        POLL_EVENT_WINDOWS.liveCandidateMinutes * 60000
    ) {
      throw new Error("INVALID_LIVE_MATCH_EVENT");
    }
  }

  if (input.category === "POST_MATCH") {
    if (
      match.status !== "FINISHED" ||
      kickoffAt > now ||
      eventAt !== observedAt ||
      !Number.isSafeInteger(match.homeScore) ||
      !Number.isSafeInteger(match.awayScore) ||
      (match.homeScore ?? -1) < 0 ||
      (match.awayScore ?? -1) < 0 ||
      expiresAt >
        observedAt +
        POLL_EVENT_WINDOWS.postMatchCandidateMinutes *
        60000
    ) {
      throw new Error("INVALID_POST_MATCH_EVENT");
    }
  }

  const identity = JSON.stringify([
    match.fixtureProvider,
    match.sport,
    match.fixtureId,
    input.category,
  ]);

  return {
    eventKey: `poll:match:${sha256(identity)}`,
    evidenceData: JSON.stringify(match),
    fixtureProvider: match.fixtureProvider,
    fixtureId: match.fixtureId,
    competitionId: match.competitionId ?? null,
    providerStatus: match.providerStatus,
  };
}

export async function registerPollEventCandidate(
  input: PollEventInput
) {
  if (!isPollAutomationEnabled()) {
    return {
      registered: false,
      candidateId: null,
    };
  }

  await ensurePollSettings();

  const client =
    await getDiscoveryPool().connect();

  try {
    await client.query("BEGIN");

    const settingsResult =
      await client.query<PollAutomationSettings>(`
        SELECT *
        FROM public.poll_automation_settings
        WHERE "settingsKey" = $1
        FOR UPDATE
      `, [POLL_SETTINGS_KEY]);

    const rawSettings = settingsResult.rows[0];

    if (!rawSettings) {
      throw new Error("POLL_SETTINGS_NOT_FOUND");
    }

    const settings =
      validatePollSettings(rawSettings);

    if (
      !settings.enabled ||
      !settings.sports.includes(input.sport)
    ) {
      await client.query("COMMIT");

      return {
        registered: false,
        candidateId: null,
      };
    }

    const clock = await client.query<{
      nowMs: string;
    }>(`
      SELECT (
        EXTRACT(EPOCH FROM clock_timestamp()) * 1000
      )::bigint::text AS "nowMs"
    `);

    const now = Number(clock.rows[0].nowMs);

    const evidence = validateEvent(input, now);

    const priority =
      calculatePollEventPriority(
        input.category,
        input.sport,
        settings
      );

    const inserted = await client.query<{
      id: number;
    }>(`
      INSERT INTO public.poll_event_candidates (
        "eventKey",
        "category",
        "sport",
        "fixtureProvider",
        "fixtureId",
        "competitionId",
        "eventType",
        "providerStatus",
        "priority",
        "evidenceData",
        "evidenceFingerprint",
        "status",
        "detectedAt",
        "eventAt",
        "expiresAt",
        "updatedAt"
      )
      SELECT
        $1, $2, $3, $4, $5, $6,
        $7, $8, $9, $10, $11,
        'PENDING',
        clock_timestamp(),
        $12::timestamptz,
        $13::timestamptz,
        NOW()
      WHERE $13::timestamptz >
        clock_timestamp()
      ON CONFLICT ("eventKey") DO UPDATE
      SET
        "providerStatus" = EXCLUDED."providerStatus",
        "priority" = EXCLUDED."priority",
        "evidenceData" = EXCLUDED."evidenceData",
        "evidenceFingerprint" =
          EXCLUDED."evidenceFingerprint",
        "eventAt" = EXCLUDED."eventAt",
        "expiresAt" = EXCLUDED."expiresAt",
        "updatedAt" = NOW()
      WHERE poll_event_candidates."status" = 'PENDING'
        AND poll_event_candidates."expiresAt" >
          clock_timestamp()
        AND poll_event_candidates."category" =
          EXCLUDED."category"
        AND poll_event_candidates."sport" =
          EXCLUDED."sport"
        AND poll_event_candidates."fixtureProvider"
          IS NOT DISTINCT FROM EXCLUDED."fixtureProvider"
        AND poll_event_candidates."fixtureId"
          IS NOT DISTINCT FROM EXCLUDED."fixtureId"
        AND poll_event_candidates."competitionId"
          IS NOT DISTINCT FROM EXCLUDED."competitionId"
        AND (
          CASE
            WHEN EXCLUDED."category" = 'BREAKING_NEWS'
              THEN (
                EXCLUDED."evidenceData"::jsonb
                  ->> 'retrievedAt'
              )::timestamptz
            ELSE (
              EXCLUDED."evidenceData"::jsonb
                ->> 'observedAt'
            )::timestamptz
          END
        ) > (
          CASE
            WHEN poll_event_candidates."category" =
              'BREAKING_NEWS'
              THEN (
                poll_event_candidates."evidenceData"::jsonb
                  ->> 'retrievedAt'
              )::timestamptz
            ELSE (
              poll_event_candidates."evidenceData"::jsonb
                ->> 'observedAt'
            )::timestamptz
          END
        )
      RETURNING "id"
    `, [
      evidence.eventKey,
      input.category,
      input.sport,
      evidence.fixtureProvider,
      evidence.fixtureId,
      evidence.competitionId,
      input.eventType,
      evidence.providerStatus,
      priority,
      evidence.evidenceData,
      sha256(evidence.evidenceData),
      input.eventAt,
      input.expiresAt,
    ]);

    await client.query("COMMIT");

    return {
      registered: inserted.rowCount === 1,
      candidateId: inserted.rows[0]?.id ?? null,
    };

  } catch (error) {
    await client.query("ROLLBACK")
      .catch(() => {});

    throw error;

  } finally {
    client.release();
  }
}
