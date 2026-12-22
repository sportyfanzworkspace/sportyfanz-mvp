import "server-only";

import {
  readCachedPollMatches,
} from "./match-event-service";

import {
  PollJobError,
} from "./job-service";

import type {
  GeneratedPollContent,
  PollContentVerificationResult,
  PollMatchEvidence,
} from "./types";

const SUPPORTED_SPORTS = [
  "Football",
  "Basketball",
  "Baseball",
  "Rugby",
  "Volleyball",
] as const;

type MatchSport =
  typeof SUPPORTED_SPORTS[number];

function lagosDate(value: Date): string {
  const parts =
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Africa/Lagos",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(value);

  const get = (type: string) =>
    parts.find(part => part.type === type)?.value;

  return [
    get("year"),
    get("month"),
    get("day"),
  ].join("-");
}

export async function assertFreshPollMatch(
  content: GeneratedPollContent,
  verification: PollContentVerificationResult
): Promise<void> {
  if (
    ![
      "PRE_MATCH",
      "LIVE_MATCH",
      "POST_MATCH",
    ].includes(content.category)
  ) {
    return;
  }

  const fixture = content.fixture;

  if (
    !fixture ||
    !SUPPORTED_SPORTS.includes(
      content.sport as MatchSport
    )
  ) {
    throw new PollJobError(
      "MATCH_PUBLICATION_FIXTURE_INVALID"
    );
  }

  const evidence =
    JSON.parse(verification.evidenceData);

  const original =
    evidence.match as PollMatchEvidence | null;

  if (
    !original ||
    original.fixtureId !== fixture.fixtureId ||
    original.fixtureProvider !==
      fixture.fixtureProvider ||
    original.sport !== content.sport
  ) {
    throw new PollJobError(
      "MATCH_PUBLICATION_EVIDENCE_INVALID"
    );
  }

  const kickoff =
    Date.parse(original.kickoffAt);

  if (!Number.isFinite(kickoff)) {
    throw new PollJobError(
      "MATCH_KICKOFF_INVALID"
    );
  }

  const dates = new Set([
    lagosDate(new Date(kickoff)),
    new Date(kickoff)
      .toISOString().slice(0, 10),
    lagosDate(new Date()),
  ]);

  const observations =
    await Promise.all(
      [...dates].map(date =>
        readCachedPollMatches(
          content.sport as MatchSport,
          date
        )
      )
    );

  const matches = observations
    .flat()
    .filter(match =>
      match.fixtureId === fixture.fixtureId &&
      match.fixtureProvider ===
        fixture.fixtureProvider &&
      match.sport === content.sport
    )
    .sort((a, b) =>
      Date.parse(b.observedAt) -
      Date.parse(a.observedAt)
    );

  const latest = matches[0];

  if (!latest) {
    throw new PollJobError(
      "FRESH_MATCH_EVIDENCE_UNAVAILABLE"
    );
  }

  const now = Date.now();

  const observedAt =
    Date.parse(latest.observedAt);

  if (
    !Number.isFinite(observedAt) ||
    observedAt > now ||
    now - observedAt > 5 * 60000 ||
    observedAt <
      Date.parse(original.observedAt)
  ) {
    throw new PollJobError(
      "STALE_MATCH_PUBLICATION_EVIDENCE"
    );
  }

  if (
    latest.homeTeam !== original.homeTeam ||
    latest.awayTeam !== original.awayTeam ||
    Date.parse(latest.kickoffAt) !== kickoff ||
    (latest.competitionId ?? null) !==
      (original.competitionId ?? null)
  ) {
    throw new PollJobError(
      "MATCH_PUBLICATION_CONTEXT_CHANGED"
    );
  }

  if (
    content.category === "PRE_MATCH" &&
    (
      latest.status !== "SCHEDULED" ||
      kickoff <= now
    )
  ) {
    throw new PollJobError(
      "PRE_MATCH_WINDOW_CLOSED"
    );
  }

  if (
    content.category === "LIVE_MATCH" &&
    !["LIVE", "HALF_TIME"].includes(
      latest.status
    )
  ) {
    throw new PollJobError(
      "LIVE_MATCH_WINDOW_CLOSED"
    );
  }

  if (
    content.category === "POST_MATCH" &&
    latest.status !== "FINISHED"
  ) {
    throw new PollJobError(
      "POST_MATCH_STATUS_INVALID"
    );
  }

  // Do not publish content verified against
  // a score or match phase that has changed.
  if (
    latest.homeScore !== original.homeScore ||
    latest.awayScore !== original.awayScore ||
    latest.status !== original.status ||
    latest.providerStatus !==
      original.providerStatus
  ) {
    throw new PollJobError(
      "MATCH_PUBLICATION_CONTEXT_CHANGED"
    );
  }
}
