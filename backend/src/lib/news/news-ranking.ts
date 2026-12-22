import {
  NEWS_EDITORIAL_CONFIG,
  NEWS_TOPIC_PRIORITY,
} from "./editorial-config";

import type {
  NewsClassification,
} from "./news-classifier";

export type RankableNews = NewsClassification & {
  publishedAt: string | null;
  sourceQuality?: number;
};

function publicationTimestamp(
  publishedAt: string | null
): number | null {
  if (!publishedAt) return null;

  const timestamp = Date.parse(publishedAt);
  return Number.isFinite(timestamp) ? timestamp : null;
}

export function calculateNewsScore(
  story: RankableNews,
  now = Date.now()
): number {
  const weights =
    NEWS_EDITORIAL_CONFIG.rankingWeights;

  const timestamp = publicationTimestamp(
    story.publishedAt
  );

  if (timestamp !== null && timestamp > now) {
    return -1;
  }

  // Keep undated stories eligible, but rank them below dated stories.
  if (timestamp === null) {
    return 0;
  }

  const ageHours = (now - timestamp) / 3600000;

  const freshness = ageHours === null
    ? 0
    : Math.max(
        0,
        1 - ageHours /
          NEWS_EDITORIAL_CONFIG.latestNewsHours
      );

  const importance =
    NEWS_TOPIC_PRIORITY[story.topic] / 100;

  const regionalRelevance =
    story.geography === "Nigeria"
      ? 1
      : story.geography === "Africa"
        ? 0.8
        : 0.5;

  const footballPriority =
    story.sport === "Football" ? 1 : 0;

  const sourceQuality = Number.isFinite(
    story.sourceQuality
  )
    ? Math.max(
        0,
        Math.min(100, story.sourceQuality!)
      ) / 100
    : 0;

  const score =
    freshness * weights.freshness +
    importance * weights.importance +
    regionalRelevance *
      weights.regionalRelevance +
    footballPriority *
      weights.footballPriority +
    sourceQuality * weights.sourceQuality;

  return Math.round(score * 100) / 100;
}

export function rankNews<
  T extends RankableNews
>(
  stories: readonly T[],
  now = Date.now()
): Array<T & { editorialScore: number }> {
  return stories
    .map(story => ({
      ...story,
      editorialScore:
        calculateNewsScore(story, now),
    }))
    .filter(story =>
      story.editorialScore >= 0
    )
    .sort((a, b) => {
      const scoreDifference =
        b.editorialScore - a.editorialScore;

      if (scoreDifference !== 0) {
        return scoreDifference;
      }

      const aDate = publicationTimestamp(a.publishedAt);
      const bDate = publicationTimestamp(b.publishedAt);

      return (bDate ?? -Infinity) -
        (aDate ?? -Infinity);
    });
}
