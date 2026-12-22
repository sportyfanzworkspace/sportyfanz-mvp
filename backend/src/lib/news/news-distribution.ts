import {
  NEWS_EDITORIAL_CONFIG,
  type NewsGeography,
} from "./editorial-config";

type DistributableNews = {
  id: string;
  sport: string;
  geography: NewsGeography;
  editorialScore: number;
  publishedAt: string | null;
};

type SportGroup =
  keyof typeof NEWS_EDITORIAL_CONFIG.sportTargets;

function sportGroup(
  sport: string
): SportGroup {
  if (
    ["Boxing", "MMA", "Wrestling",
     "Combat Sports"].includes(sport)
  ) {
    return "Combat Sports";
  }

  if (
    Object.prototype.hasOwnProperty.call(
      NEWS_EDITORIAL_CONFIG.sportTargets,
      sport
    )
  ) {
    return sport as SportGroup;
  }

  return "Other";
}

export function distributeNews<
  T extends DistributableNews
>(
  stories: readonly T[],
  limit = 60
): T[] {
  const maximum = Math.max(
    0,
    Math.min(200, Math.floor(limit))
  );

  const remaining = [...stories]
    .filter(story =>
      Number.isFinite(story.editorialScore) &&
      story.editorialScore >= 0
    )
    .sort((a, b) =>
      b.editorialScore - a.editorialScore
    );

  const selected: T[] = [];
  const selectedIds = new Set<string>();

  const geographyCounts:
    Record<NewsGeography, number> = {
      Nigeria: 0,
      Africa: 0,
      International: 0,
    };

  const sportCounts:
    Record<SportGroup, number> = {
      Football: 0,
      Basketball: 0,
      Tennis: 0,
      "Formula 1": 0,
      "Combat Sports": 0,
      Cricket: 0,
      Other: 0,
    };

  while (
    remaining.length &&
    selected.length < maximum
  ) {
    const nextPosition =
      selected.length + 1;

    let bestIndex = -1;
    let bestScore = -Infinity;

    // Never allow distribution adjustments to push undated
    // stories ahead of stories with valid publication dates.
    const hasDatedStories = remaining.some(story =>
      story.publishedAt !== null &&
      Number.isFinite(Date.parse(story.publishedAt))
    );

    for (
      let index = 0;
      index < remaining.length;
      index++
    ) {
      const story = remaining[index];

      if (selectedIds.has(story.id)) {
        continue;
      }

      const hasValidDate =
        story.publishedAt !== null &&
        Number.isFinite(Date.parse(story.publishedAt));

      if (hasDatedStories && !hasValidDate) {
        continue;
      }

      const geography = story.geography;
      const group = sportGroup(story.sport);

      const geographyTarget =
        NEWS_EDITORIAL_CONFIG
          .geographyTargets[geography] / 100;

      const sportTarget =
        NEWS_EDITORIAL_CONFIG
          .sportTargets[group] / 100;

      const geographyDeficit =
        nextPosition * geographyTarget -
        geographyCounts[geography];

      const sportDeficit =
        nextPosition * sportTarget -
        sportCounts[group];

      // Soft adjustments, not compulsory quotas.
      const geographyAdjustment =
        Math.max(
          -15,
          Math.min(15, geographyDeficit * 5)
        );

      const sportAdjustment =
        Math.max(
          -12,
          Math.min(12, sportDeficit * 4)
        );

      const score =
        story.editorialScore +
        geographyAdjustment +
        sportAdjustment;

      if (score > bestScore) {
        bestScore = score;
        bestIndex = index;
      }
    }

    if (bestIndex < 0) break;

    const [story] =
      remaining.splice(bestIndex, 1);

    selected.push(story);
    selectedIds.add(story.id);

    geographyCounts[story.geography]++;
    sportCounts[sportGroup(story.sport)]++;
  }

  return selected;
}
