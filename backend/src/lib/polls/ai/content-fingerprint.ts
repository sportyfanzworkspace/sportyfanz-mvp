import "server-only";

import { createHash } from "node:crypto";

import type {
  GeneratedPollContent,
} from "./types";

export function normalizePollText(
  value: string
): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function createPollContentFingerprint(
  content: GeneratedPollContent
): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        question: normalizePollText(content.question),
        options: content.options
          .map(normalizePollText)
          .sort(),
      })
    )
    .digest("hex");
}


/**
 * Binds verification to the complete content.
 * The existing content fingerprint remains a
 * separate question-and-options deduplication key.
 */
export function createPollVerificationFingerprint(
  content: GeneratedPollContent
): string {
  return createHash("sha256")
    .update(
      JSON.stringify({
        version:
          content.imageSelection === undefined
            ? 1
            : 2,
        source: content.source,
        category: content.category,
        sport: content.sport,
        question: content.question,
        description: content.description ?? null,
        options: content.options,
        imagePrompt: content.imagePrompt ?? null,
        ...(content.imageSelection === undefined
          ? {}
          : {
              imageSelection:
                content.imageSelection,
            }),
        fixture: content.fixture
          ? {
              sport: content.fixture.sport,
              fixtureProvider:
                content.fixture.fixtureProvider,
              fixtureId: content.fixture.fixtureId,
              competitionId:
                content.fixture.competitionId ?? null,
            }
          : null,
        sources: content.sources.map(source => ({
          ...(source.publishedAt === undefined
            ? {}
            : {
                publishedAt: source.publishedAt,
              }),
          url: source.url,
          title: source.title,
          retrievedAt: source.retrievedAt,
          excerpt: source.excerpt,
        })),
      })
    )
    .digest("hex");
}
