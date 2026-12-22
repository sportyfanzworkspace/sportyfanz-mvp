import "server-only";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import {
  getApiSportsProvider,
} from "@/lib/discovery/providers/config";

import {
  persistentCacheKey,
  readPersistentCache,
} from "@/lib/discovery/sync/cache";

import {
  isPollAutomationEnabled,
} from "./config";

import {
  getPollAutomationSettings,
} from "./settings-service";

import {
  registerPollEventCandidate,
  POLL_EVENT_WINDOWS,
  type PollEventInput,
} from "./event-candidate-service";

import type {
  PollAutomationSport,
  PollMatchEvidence,
  PollMatchStatus,
} from "./types";

const MATCH_SPORTS = [
  "Football",
  "Basketball",
  "Baseball",
  "Rugby",
  "Volleyball",
] as const;

type MatchSport =
  (typeof MATCH_SPORTS)[number];

type JsonRecord = Record<string, unknown>;

function record(value: unknown): JsonRecord {
  return value !== null &&
    typeof value === "object" &&
    !Array.isArray(value)
    ? value as JsonRecord
    : {};
}

function text(value: unknown): string | null {
  return typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= 200
    ? value.trim()
    : null;
}

function positiveId(value: unknown): string | null {
  return typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value > 0
    ? String(value)
    : null;
}

function score(value: unknown): number | null {
  const raw =
    typeof value === "number"
      ? value
      : record(value).total;

  return typeof raw === "number" &&
    Number.isSafeInteger(raw) &&
    raw >= 0 &&
    raw <= 10000
    ? raw
    : null;
}

function isArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

export function normalizePollMatchStatus(
  sport: MatchSport,
  providerStatus: string
): PollMatchStatus {
  const status =
    providerStatus.trim().toUpperCase();

  if (status === "NS") {
    return "SCHEDULED";
  }

  if (
    ["PST", "POSTP", "POST", "SUSP"]
      .includes(status)
  ) {
    return "POSTPONED";
  }

  if (
    ["CANC", "CANCELLED", "ABD", "AWD", "WO"]
      .includes(status)
  ) {
    return "CANCELLED";
  }

  if (sport === "Football") {
    if (
      ["1H", "2H", "ET", "P", "LIVE"]
        .includes(status)
    ) {
      return "LIVE";
    }

    if (["HT", "BT"].includes(status)) {
      return "HALF_TIME";
    }

    if (["FT", "AET", "PEN"].includes(status)) {
      return "FINISHED";
    }

    return "UNKNOWN";
  }

  const liveStatuses: Record<
    Exclude<MatchSport, "Football">,
    string[]
  > = {
    Basketball: [
      "Q1", "Q2", "Q3", "Q4", "OT", "LIVE",
    ],
    Baseball: [
      "IN", "LIVE",
    ],
    Rugby: [
      "1H", "2H", "ET", "LIVE",
    ],
    Volleyball: [
      "S1", "S2", "S3", "S4", "S5", "LIVE",
    ],
  };

  if (liveStatuses[sport].includes(status)) {
    return "LIVE";
  }

  if (["HT", "BT"].includes(status)) {
    return "HALF_TIME";
  }

  if (
    status === "FT" ||
    (
      sport === "Basketball" &&
      status === "AOT"
    ) ||
    (
      sport === "Rugby" &&
      ["AET", "AP"].includes(status)
    )
  ) {
    return "FINISHED";
  }

  // Never treat unknown statuses as scheduled.
  return "UNKNOWN";
}

export function normalizePollMatchEvidence(
  sport: MatchSport,
  value: unknown,
  observedAt: string,
  now = Date.now()
): PollMatchEvidence | null {
  const item = record(value);

  const fixture =
    sport === "Football"
      ? record(item.fixture)
      : item;

  const teams = record(item.teams);
  const home = record(teams.home);
  const away = record(teams.away);
  const league = record(item.league);

  const fixtureId = positiveId(fixture.id);
  const homeId = positiveId(home.id);
  const awayId = positiveId(away.id);

  const homeTeam = text(home.name);
  const awayTeam = text(away.name);

  const providerStatus =
    text(record(fixture.status).short);

  const rawDate = text(fixture.date);

  const provider = getApiSportsProvider(
    sport.toLowerCase()
  );

  if (
    !provider ||
    !fixtureId ||
    !homeId ||
    !awayId ||
    homeId === awayId ||
    !homeTeam ||
    !awayTeam ||
    homeTeam === awayTeam ||
    !providerStatus ||
    !rawDate ||
    !/(Z|[+-]\d{2}:\d{2})$/.test(rawDate)
  ) {
    return null;
  }

  const kickoff = Date.parse(rawDate);
  const observed = Date.parse(observedAt);

  if (
    !Number.isFinite(kickoff) ||
    !Number.isFinite(observed) ||
    observed > now ||
    now - observed >
      POLL_EVENT_WINDOWS.matchEvidenceAgeMinutes *
      60000
  ) {
    return null;
  }

  const status = normalizePollMatchStatus(
    sport,
    providerStatus
  );

  if (
    ["UNKNOWN", "POSTPONED", "CANCELLED"]
      .includes(status)
  ) {
    return null;
  }

  const scores = record(
    sport === "Football"
      ? item.goals
      : item.scores
  );

  const homeScore = score(scores.home);
  const awayScore = score(scores.away);

  if (
    status === "FINISHED" &&
    (homeScore === null || awayScore === null)
  ) {
    return null;
  }

  return {
    sport,
    fixtureProvider: provider.providerName,
    fixtureId,
    competitionId:
      positiveId(league.id) ?? undefined,
    competitionName:
      text(league.name) ?? undefined,
    homeTeam,
    awayTeam,
    status,
    providerStatus,
    homeScore,
    awayScore,
    kickoffAt:
      new Date(kickoff).toISOString(),
    observedAt:
      new Date(observed).toISOString(),
  };
}

function lagosDate(value: Date): string {
  const parts = new Intl.DateTimeFormat(
    "en-CA",
    {
      timeZone: "Africa/Lagos",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }
  ).formatToParts(value);

  const get = (type: string) =>
    parts.find(part => part.type === type)?.value;

  return [
    get("year"),
    get("month"),
    get("day"),
  ].join("-");
}

export async function readCachedPollMatches(
  sport: MatchSport,
  date: string
): Promise<PollMatchEvidence[]> {
  const provider = getApiSportsProvider(
    sport.toLowerCase()
  );

  if (!provider) return [];

  const endpoint =
    sport === "Football"
      ? "/fixtures"
      : "/games";

  const parameters =
    sport === "Football" ||
    sport === "Basketball"
      ? {
          date,
          timezone: "Africa/Lagos",
        }
      : { date };

  const key = persistentCacheKey(
    provider.providerName,
    endpoint,
    parameters
  );

  const cached = await readPersistentCache(
    key,
    provider.providerName,
    endpoint,
    isArray
  );

  if (!cached) return [];

  // Preserve the provider's original observation
  // timestamp. Do not replace it with current time.
  return cached.data
    .map(value =>
      normalizePollMatchEvidence(
        sport,
        value,
        cached.fetchedAt
      )
    )
    .filter(
      (value): value is PollMatchEvidence =>
        value !== null
    );
}

async function hasRecentLiveObservation(
  match: PollMatchEvidence
): Promise<boolean> {
  // A fresh fetch of an old finished match is not
  // proof that the match recently finished.
  const result = await getDiscoveryPool().query(`
    SELECT "id"
    FROM public.poll_event_candidates
    WHERE "fixtureProvider" = $1
      AND "sport" = $2
      AND "fixtureId" = $3
      AND "category" = 'LIVE_MATCH'
      AND "eventAt" <= $4::timestamptz
      AND "eventAt" >=
        $4::timestamptz - INTERVAL '30 minutes'
    LIMIT 1
  `, [
    match.fixtureProvider,
    match.sport,
    match.fixtureId,
    match.observedAt,
  ]);

  return (result.rowCount ?? 0) > 0;
}

export async function buildPollMatchEvent(
  match: PollMatchEvidence,
  now = Date.now()
): Promise<PollEventInput | null> {
  const kickoff = Date.parse(match.kickoffAt);
  const observed = Date.parse(match.observedAt);

  if (
    !Number.isFinite(kickoff) ||
    !Number.isFinite(observed) ||
    observed > now ||
    now - observed >
      POLL_EVENT_WINDOWS.matchEvidenceAgeMinutes *
      60000
  ) {
    return null;
  }

  if (
    match.status === "SCHEDULED" &&
    kickoff > now + 2 * 60000 &&
    kickoff - now <=
      POLL_EVENT_WINDOWS.preMatchMinutes * 60000
  ) {
    return {
      category: "PRE_MATCH",
      sport: match.sport,
      eventType: "UPCOMING_FIXTURE",
      eventAt: match.kickoffAt,
      expiresAt: match.kickoffAt,
      matchEvidence: match,
    };
  }

  if (
    ["LIVE", "HALF_TIME"].includes(match.status) &&
    kickoff <= now
  ) {
    const expiresAt =
      observed +
      POLL_EVENT_WINDOWS.liveCandidateMinutes *
      60000;

    if (expiresAt <= now + 2 * 60000) {
      return null;
    }

    return {
      category: "LIVE_MATCH",
      sport: match.sport,
      eventType: "LIVE_FIXTURE",
      eventAt: match.observedAt,
      expiresAt:
        new Date(expiresAt).toISOString(),
      matchEvidence: match,
    };
  }

  if (
    match.status === "FINISHED" &&
    kickoff <= now &&
    match.homeScore != null &&
    match.awayScore != null &&
    await hasRecentLiveObservation(match)
  ) {
    const expiresAt =
      observed +
      POLL_EVENT_WINDOWS.postMatchCandidateMinutes *
      60000;

    if (expiresAt <= now + 2 * 60000) {
      return null;
    }

    return {
      category: "POST_MATCH",
      sport: match.sport,
      eventType: "COMPLETED_FIXTURE",
      eventAt: match.observedAt,
      expiresAt:
        new Date(expiresAt).toISOString(),
      matchEvidence: match,
    };
  }

  return null;
}

export async function detectCachedPollMatchEvents() {
  if (!isPollAutomationEnabled()) {
    return {
      enabled: false,
      scannedMatches: 0,
      registeredEvents: 0,
      failedSports: 0,
    };
  }

  const settings =
    await getPollAutomationSettings();

  if (!settings.enabled) {
    return {
      enabled: false,
      scannedMatches: 0,
      registeredEvents: 0,
      failedSports: 0,
    };
  }

  const date = lagosDate(new Date());

  let scannedMatches = 0;
  let registeredEvents = 0;
  let failedSports = 0;

  const enabledSports =
    MATCH_SPORTS.filter(sport =>
      settings.sports.includes(
        sport as PollAutomationSport
      )
    );

  for (const sport of enabledSports) {
    try {
      const matches =
        await readCachedPollMatches(
          sport,
          date
        );

      scannedMatches += matches.length;

      const candidates = matches
        .filter(match => {
          if (
            ["LIVE", "HALF_TIME"]
              .includes(match.status)
          ) {
            return true;
          }

          if (match.status === "FINISHED") {
            return true;
          }

          const remaining =
            Date.parse(match.kickoffAt) -
            Date.now();

          return remaining > 0 &&
            remaining <=
              POLL_EVENT_WINDOWS.preMatchMinutes *
              60000;
        })
        .sort((a, b) => {
          const rank = (match: PollMatchEvidence) =>
            ["LIVE", "HALF_TIME"]
              .includes(match.status)
              ? 0
              : match.status === "FINISHED"
                ? 1
                : 2;

          return rank(a) - rank(b) ||
            Date.parse(b.kickoffAt) -
            Date.parse(a.kickoffAt);
        })
        .slice(0, 30);

      for (const match of candidates) {
        const event =
          await buildPollMatchEvent(match);

        if (!event) continue;

        const result =
          await registerPollEventCandidate(event);

        if (result.registered) {
          registeredEvents += 1;
        }
      }
    } catch {
      failedSports += 1;

      console.warn(
        "[AI Polls] Match detection unavailable",
        { sport }
      );
    }
  }

  return {
    enabled: true,
    scannedMatches,
    registeredEvents,
    failedSports,
  };
}
