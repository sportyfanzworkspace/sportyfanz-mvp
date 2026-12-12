import "server-only";

import { randomInt } from "node:crypto";

import {
  acquireRecentTriviaCandidates,
} from "./recent-evidence-service";

import {
  retrieveTriviaEvidence,
  type TriviaEvidence,
} from "./evidence-retriever";

import {
  TRIVIA_EVIDENCE_CATALOGUE,
} from "./evidence-catalogue";

import type {
  AITriviaSport,
} from "./types";

export type SportTriviaEvidence =
  TriviaEvidence & {
    sport: AITriviaSport;
    evidenceKind?: "RECENT_ARTICLE" | "GENERAL";
    publishedAt?: string;
  };

const MAX_SPORTS_PER_BATCH = 5;
const MAX_SOURCE_ATTEMPTS = 10;
const MAX_PARALLEL_REQUESTS = 3;
const MAX_EVIDENCE_ITEMS = 5;
const MAX_TEXT_PER_ITEM = 6000;
const MAX_RECENT_EVIDENCE_ITEMS = 3;
const MAX_RECENT_SOURCE_ATTEMPTS = 6;

function shuffle<T>(
  values: readonly T[]
): T[] {
  const result = [...values];

  for (
    let index = result.length - 1;
    index > 0;
    index--
  ) {
    const other = randomInt(index + 1);

    [result[index], result[other]] = [
      result[other],
      result[index],
    ];
  }

  return result;
}

export async function acquireTriviaEvidence(
  sports: readonly AITriviaSport[]
): Promise<SportTriviaEvidence[]> {
  const selected = shuffle(
    [...new Set(sports)]
  ).slice(0, MAX_SPORTS_PER_BATCH);

  const candidates: {
    sport: AITriviaSport;
    url: string;
  }[] = [];

  // Interleave sports so one sport cannot
  // consume the entire acquisition budget.
  const queues = selected.map(sport => ({
    sport,
    urls: shuffle(
      TRIVIA_EVIDENCE_CATALOGUE[sport] ?? []
    ),
  }));

  while (
    candidates.length < MAX_SOURCE_ATTEMPTS
  ) {
    let added = false;

    for (const queue of queues) {
      const url = queue.urls.shift();

      if (!url) continue;

      candidates.push({
        sport: queue.sport,
        url,
      });

      added = true;

      if (
        candidates.length >= MAX_SOURCE_ATTEMPTS
      ) {
        break;
      }
    }

    if (!added) break;
  }

  const accepted: SportTriviaEvidence[] = [];
  const seen = new Set<string>();

  // Retrieve recent articles before general sources.
  // All article URLs still pass through the existing
  // trusted evidence retrieval and validation service.
  const recentCandidates =
    await acquireRecentTriviaCandidates(sports);

  const recentAttempts = recentCandidates.slice(
    0,
    MAX_RECENT_SOURCE_ATTEMPTS
  );

  for (
    let offset = 0;
    offset < recentAttempts.length;
    offset += MAX_PARALLEL_REQUESTS
  ) {
    const batch = recentAttempts.slice(
      offset,
      offset + MAX_PARALLEL_REQUESTS
    );

    const results = await Promise.all(
      batch.map(async candidate => {
        const evidence = await retrieveTriviaEvidence(
          candidate.url,
          candidate.sport
        );

        if (!evidence) return null;

        const recent: SportTriviaEvidence = {
          ...evidence,
          sport: candidate.sport,
          evidenceKind: "RECENT_ARTICLE",
          publishedAt: candidate.publishedAt,
          text: evidence.text.slice(
            0,
            MAX_TEXT_PER_ITEM
          ),
        };

        return recent;
      })
    );

    for (const evidence of results) {
      if (!evidence) continue;
      if (seen.has(evidence.url)) continue;

      seen.add(evidence.url);
      accepted.push(evidence);

      if (
        accepted.length >= MAX_RECENT_EVIDENCE_ITEMS
      ) {
        break;
      }
    }

    if (
      accepted.length >= MAX_RECENT_EVIDENCE_ITEMS
    ) {
      break;
    }
  }

  const recentEvidenceCount = accepted.length;

  console.info(
    "[AI Trivia] Recent article retrieval completed",
    {
      candidates: recentCandidates.length,
      acceptedSources: recentEvidenceCount,
      sports: [
        ...new Set(
          accepted.map(item => item.sport)
        ),
      ],
    }
  );

  for (
    let offset = 0;
    offset < candidates.length;
    offset += MAX_PARALLEL_REQUESTS
  ) {
    const batch = candidates.slice(
      offset,
      offset + MAX_PARALLEL_REQUESTS
    );

    const results = await Promise.all(
      batch.map(async candidate => {
        const evidence =
          await retrieveTriviaEvidence(
            candidate.url,
            candidate.sport
          );

        if (!evidence) return null;

        return {
          ...evidence,
          sport: candidate.sport,
          evidenceKind: "GENERAL" as const,
          text: evidence.text.slice(
            0,
            MAX_TEXT_PER_ITEM
          ),
        };
      })
    );

    for (const evidence of results) {
      if (!evidence) continue;

      if (seen.has(evidence.url)) continue;

      seen.add(evidence.url);
      accepted.push(evidence);

      if (
        accepted.length >= MAX_EVIDENCE_ITEMS
      ) {
        break;
      }
    }

    if (
      accepted.length >= MAX_EVIDENCE_ITEMS
    ) {
      break;
    }
  }

  console.info(
    "[AI Trivia] Evidence acquisition completed",
    {
      requestedSports: selected.length,
      acceptedSources: accepted.length,
      recentSources: recentEvidenceCount,
      generalSources:
        accepted.length - recentEvidenceCount,
      availableSports: [
        ...new Set(
          accepted.map(item => item.sport)
        ),
      ],
    }
  );

  return accepted;
}
