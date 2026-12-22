import {
  NEWS_EDITORIAL_CONFIG,
} from "./editorial-config";

export function normalizeNewsText(
  value: string
): string {
  return value
    .normalize("NFKC")
    .replace(
      /<script\b[^>]*>[\s\S]*?<\/script>/gi,
      " "
    )
    .replace(
      /<style\b[^>]*>[\s\S]*?<\/style>/gi,
      " "
    )
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(
      /\b(read more|click here|read the complete article)\b/gi,
      " "
    )
    .replace(/\s+/g, " ")
    .trim();
}

export function newsWords(
  value: string
): string[] {
  return normalizeNewsText(value).match(
    /[\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*/gu
  ) ?? [];
}

export function countNewsWords(
  value: string
): number {
  return newsWords(value).length;
}

export function validateNewsDescription(
  title: string,
  description: string
): {
  valid: boolean;
  wordCount: number;
  reason: string | null;
} {
  const clean = normalizeNewsText(description);
  const words = newsWords(clean);
  const wordCount = words.length;

  function reject(reason: string) {
    return {
      valid: false,
      wordCount,
      reason,
    };
  }

  if (!normalizeNewsText(title)) {
    return reject("MISSING_TITLE");
  }

  if (
    clean.toLowerCase() ===
    normalizeNewsText(title).toLowerCase()
  ) {
    return reject("REPEATED_HEADLINE");
  }

  if (
    wordCount <
    NEWS_EDITORIAL_CONFIG.minimumDescriptionWords
  ) {
    return reject("DESCRIPTION_TOO_SHORT");
  }

  if (
    wordCount >
    NEWS_EDITORIAL_CONFIG.maximumDescriptionWords
  ) {
    return reject("DESCRIPTION_TOO_LONG");
  }

  const uniqueWords = new Set(
    words.map(word => word.toLowerCase())
  );

  if (uniqueWords.size / wordCount < 0.35) {
    return reject("EXCESSIVE_REPETITION");
  }

  if (/(?:\.\.\.|…)\s*$/.test(clean)) {
    return reject("INCOMPLETE_DESCRIPTION");
  }

  if (!/[.!?]["'”’)]*$/.test(clean)) {
    return reject("INCOMPLETE_SENTENCE");
  }

  return {
    valid: true,
    wordCount,
    reason: null,
  };
}

export function isRecentNewsDate(
  publishedAt: string | null,
  now = Date.now()
): boolean {
  if (!publishedAt) return false;

  const timestamp = Date.parse(publishedAt);

  return (
    Number.isFinite(timestamp) &&
    timestamp <= now &&
    now - timestamp <=
      NEWS_EDITORIAL_CONFIG.latestNewsHours *
      3600000
  );
}
