import {
  normalizeNewsText,
  newsWords,
} from "./editorial-quality";

export type DeduplicatableNews = {
  title: string;
  link: string;
  sport: string;
  topic: string;
  publishedAt: string | null;
  summary?: string;
};

const STOP_WORDS = new Set([
  "a", "an", "the", "and", "or",
  "of", "to", "in", "on", "at",
  "for", "with", "from", "by",
  "is", "are", "was", "were",
  "has", "have", "had", "as",
  "after", "before", "over",
  "news", "breaking", "update",
]);

const DUPLICATE_TIME_WINDOW_MS = 24 * 60 * 60 * 1000;
const HEADLINE_SIMILARITY_THRESHOLD = 0.85;

export function canonicalEditorialUrl(value: string): string | null {
  try {
    const url = new URL(value);

    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port
    ) {
      return null;
    }

    url.hash = "";

    for (const key of [...url.searchParams.keys()]) {
      if (
        /^utm_/i.test(key) ||
        [
          "at_medium",
          "at_campaign",
          "ocid",
          "fbclid",
          "gclid",
        ].includes(key.toLowerCase())
      ) {
        url.searchParams.delete(key);
      }
    }

    url.searchParams.sort();

    return url.toString().replace(/\/$/, "");
  } catch {
    return null;
  }
}

export function normalizeNewsHeadline(title: string): string {
  return normalizeNewsText(title)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function headlineTokens(title: string): Set<string> {
  return new Set(
    newsWords(title)
      .map(word => word.toLowerCase())
      .filter(word =>
        word.length > 1 &&
        !STOP_WORDS.has(word)
      )
  );
}

export function headlineSimilarity(
  first: string,
  second: string
): number {
  const a = headlineTokens(first);
  const b = headlineTokens(second);

  if (a.size < 4 || b.size < 4) {
    return 0;
  }

  const intersection = [...a].filter(word => b.has(word)).length;
  const union = new Set([...a, ...b]).size;

  return union ? intersection / union : 0;
}

function haveSameEditorialClassification(
  first: DeduplicatableNews,
  second: DeduplicatableNews
): boolean {
  return first.sport === second.sport &&
    first.topic === second.topic;
}

function haveSameHeadlineNumbers(
  first: string,
  second: string
): boolean {
  const firstNumbers = first.match(/\b\d+\b/g) ?? [];
  const secondNumbers = second.match(/\b\d+\b/g) ?? [];

  return firstNumbers.join(",") === secondNumbers.join(",");
}

const EVENT_CONTEXT_GENERIC_WORDS = new Set([
  "boxing", "cricket", "football", "basketball", "tennis",
  "injury", "injuries", "return", "returns", "returned",
  "first", "second", "professional", "bout", "match",
  "matches", "game", "games", "win", "wins", "won",
  "miss", "misses", "ruled", "against", "after", "since",
  "says", "said", "team", "player", "sport", "competition",
]);

function hasStrongSharedEventContext(
  first: DeduplicatableNews,
  second: DeduplicatableNews
): boolean {
  if (!first.summary?.trim() || !second.summary?.trim()) {
    return false;
  }

  const firstTokens = headlineTokens(
    `${first.title} ${first.summary}`
  );
  const secondTokens = headlineTokens(
    `${second.title} ${second.summary}`
  );

  if (firstTokens.size < 4 || secondTokens.size < 4) {
    return false;
  }

  const shared = [...firstTokens].filter(word =>
    secondTokens.has(word)
  );

  const hasDistinctiveSharedSubject = shared.some(word =>
    word.length >= 5 &&
    !EVENT_CONTEXT_GENERIC_WORDS.has(word)
  );

  const overlap = shared.length /
    Math.min(firstTokens.size, secondTokens.size);

  return hasDistinctiveSharedSubject &&
    shared.length >= 4 &&
    overlap >= 0.45;
}

export function areDuplicateStories(
  first: DeduplicatableNews,
  second: DeduplicatableNews
): boolean {
  const firstUrl = canonicalEditorialUrl(first.link);
  const secondUrl = canonicalEditorialUrl(second.link);

  if (firstUrl && firstUrl === secondUrl) {
    return true;
  }

  if (!haveSameEditorialClassification(first, second)) {
    return false;
  }

  const firstTitle = normalizeNewsHeadline(first.title);
  const secondTitle = normalizeNewsHeadline(second.title);

  if (firstTitle && firstTitle === secondTitle) {
    return true;
  }

  if (!first.publishedAt || !second.publishedAt) {
    return false;
  }

  const firstDate = Date.parse(first.publishedAt);
  const secondDate = Date.parse(second.publishedAt);

  if (
    !Number.isFinite(firstDate) ||
    !Number.isFinite(secondDate) ||
    Math.abs(firstDate - secondDate) > DUPLICATE_TIME_WINDOW_MS
  ) {
    return false;
  }

  if (!haveSameHeadlineNumbers(first.title, second.title)) {
    return false;
  }

  const hasBothSummaries = Boolean(
    first.summary?.trim() && second.summary?.trim()
  );

  const firstEvidence = hasBothSummaries
    ? `${first.title} ${first.summary}`
    : first.title;
  const secondEvidence = hasBothSummaries
    ? `${second.title} ${second.summary}`
    : second.title;

  const similarity = headlineSimilarity(
    firstEvidence,
    secondEvidence
  );

  // Keep strict headline matching. When both summaries exist, also allow
  // a strong shared event match across different publishers.
  if (similarity >= HEADLINE_SIMILARITY_THRESHOLD) {
    return true;
  }

  return hasBothSummaries &&
    hasStrongSharedEventContext(first, second);
}

// Supply stories in preferred editorial order.
// The first version of a duplicate is retained.
export function deduplicateNews<T extends DeduplicatableNews>(
  stories: readonly T[]
): T[] {
  const accepted: T[] = [];

  for (const story of stories) {
    if (!canonicalEditorialUrl(story.link)) {
      continue;
    }

    if (
      accepted.some(existing =>
        areDuplicateStories(existing, story)
      )
    ) {
      continue;
    }

    accepted.push(story);
  }

  return accepted;
}
