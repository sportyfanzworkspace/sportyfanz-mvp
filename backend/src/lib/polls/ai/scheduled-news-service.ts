import "server-only";

import {
  getCachedNews,
} from "@/lib/news-feed";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import {
  canonicalNewsUrl,
  POLL_EVENT_WINDOWS,
} from "./event-candidate-service";

import {
  classifyPollNewsSport,
} from "./news-event-service";

import type {
  PollAutomationSport,
  PollEvidenceSource,
} from "./types";

export interface ScheduledNewsSelection {
  sport: PollAutomationSport;
  source: PollEvidenceSource;
}

export async function getUsedNewsUrls(
  client?: import("pg").PoolClient
): Promise<Set<string>> {
  const connection = client ?? getDiscoveryPool();

  const result =
    await connection.query<{
      generatedContent: string;
    }>(`
      SELECT j."generatedContent"
      FROM public.poll_automation_publications p
      JOIN public.poll_generation_jobs j
        ON j."id" = p."jobId"
      WHERE p."category" IN (
        'SCHEDULED',
        'BREAKING_NEWS'
      )
      AND p."publishedAt" >=
        NOW() - INTERVAL '7 days'
      AND j."generatedContent" IS NOT NULL
    `);

  const urls = new Set<string>();

  for (const row of result.rows) {
    const content =
      JSON.parse(row.generatedContent);

    if (!Array.isArray(content.sources)) {
      continue;
    }

    for (const source of content.sources) {
      if (typeof source.url === "string") {
        urls.add(canonicalNewsUrl(source.url));
      }
    }
  }

  return urls;
}

export async function selectScheduledPollNews(
  sports: readonly PollAutomationSport[],
  footballPriority: boolean
): Promise<ScheduledNewsSelection | null> {
  const news = await getCachedNews();

  const now = Date.now();

  const retrievedAt =
    Date.parse(news.updatedAt);

  if (
    !Number.isFinite(retrievedAt) ||
    retrievedAt > now ||
    now - retrievedAt > 15 * 60000
  ) {
    return null;
  }

  const usedUrls = await getUsedNewsUrls();

  const candidates: Array<
    ScheduledNewsSelection & {
      publishedAt: number;
    }
  > = [];

  for (const story of news.stories) {
    if (
      !["BBC Sport", "Sky Sports"]
        .includes(story.source) ||
      !story.publishedAt
    ) {
      continue;
    }

    const publishedAt =
      Date.parse(story.publishedAt);

    if (
      !Number.isFinite(publishedAt) ||
      publishedAt > retrievedAt ||
      now - publishedAt >
        POLL_EVENT_WINDOWS.newsAgeMinutes * 60000
    ) {
      continue;
    }

    const title = story.title.trim();

    const excerpt =
      (story.feedSummary || story.summary).trim();

    if (
      !title ||
      title.length > 1000 ||
      excerpt.length < 40
    ) {
      continue;
    }

    const text = title + " " + excerpt;

    // Conservative screening before AI generation.
    // Independent editorial verification remains
    // mandatory.
    if (
      /\b(rumou?rs?|speculation|unconfirmed|betting|gambling|odds|tragedy|fatal|death|died|abuse|allegations?|assault)\b/i
        .test(text)
    ) {
      continue;
    }

    const sport =
      classifyPollNewsSport(story);

    if (!sport || !sports.includes(sport)) {
      continue;
    }

    let url: string;

    try {
      url = canonicalNewsUrl(story.link);
    } catch {
      continue;
    }

    if (usedUrls.has(url)) {
      continue;
    }

    candidates.push({
      sport,
      publishedAt,
      source: {
        publishedAt:
          new Date(publishedAt).toISOString(),
        url,
        title,
        excerpt: excerpt.slice(0, 5000),
        retrievedAt: news.updatedAt,
      },
    });
  }

  candidates.sort((a, b) => {
    if (footballPriority) {
      const priority =
        Number(b.sport === "Football") -
        Number(a.sport === "Football");

      if (priority !== 0) {
        return priority;
      }
    }

    return b.publishedAt - a.publishedAt;
  });

  const selected = candidates[0];

  return selected
    ? {
        sport: selected.sport,
        source: selected.source,
      }
    : null;
}
