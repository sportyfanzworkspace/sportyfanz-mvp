import "server-only";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import {
  normalizePollText,
  createPollContentFingerprint,
} from "./content-fingerprint";

import type {
  GeneratedPollContent,
} from "./types";

export const POLL_DUPLICATE_POLICY = {
  recentQuestionLimit: 500,
  recentQuestionDays: 30,
  questionSimilarityThreshold: 0.85,
  optionSimilarityThreshold: 0.75,
} as const;

export type ExistingPollContent = {
  id: number;
  question: string;
  options: string[];
};

export type PollDuplicateResult = {
  duplicate: boolean;
  reason:
    | "EXACT_QUESTION"
    | "EXACT_CONTENT"
    | "SIMILAR_CONTENT"
    | null;
  existingPollId: number | null;
  similarity: number;
};

function tokens(value: string): Set<string> {
  return new Set(
    normalizePollText(value)
      .split(" ")
      .filter(Boolean)
  );
}

export function calculatePollTextSimilarity(
  first: string,
  second: string
): number {
  const a = tokens(first);
  const b = tokens(second);

  if (a.size === 0 || b.size === 0) {
    return 0;
  }

  let intersection = 0;

  for (const token of a) {
    if (b.has(token)) {
      intersection += 1;
    }
  }

  const union =
    a.size + b.size - intersection;

  return union > 0
    ? intersection / union
    : 0;
}

export function comparePollContent(
  content: GeneratedPollContent,
  existing: ExistingPollContent
): PollDuplicateResult {
  const question =
    normalizePollText(content.question);

  const existingQuestion =
    normalizePollText(existing.question);

  const fingerprint =
    createPollContentFingerprint(content);

  const existingFingerprint =
    createPollContentFingerprint({
      ...content,
      question: existing.question,
      options: existing.options,
    });

  if (fingerprint === existingFingerprint) {
    return {
      duplicate: true,
      reason: "EXACT_CONTENT",
      existingPollId: existing.id,
      similarity: 1,
    };
  }

  if (question === existingQuestion) {
    return {
      duplicate: true,
      reason: "EXACT_QUESTION",
      existingPollId: existing.id,
      similarity: 1,
    };
  }

  const questionSimilarity =
    calculatePollTextSimilarity(
      content.question,
      existing.question
    );

  const optionSimilarity =
    calculatePollTextSimilarity(
      content.options.join(" "),
      existing.options.join(" ")
    );

  const duplicate =
    questionSimilarity >=
      POLL_DUPLICATE_POLICY
        .questionSimilarityThreshold &&
    optionSimilarity >=
      POLL_DUPLICATE_POLICY
        .optionSimilarityThreshold;

  return {
    duplicate,
    reason: duplicate
      ? "SIMILAR_CONTENT"
      : null,
    existingPollId: duplicate
      ? existing.id
      : null,
    similarity: questionSimilarity,
  };
}

export async function getRecentPollContent(
  client?: import("pg").PoolClient
): Promise<ExistingPollContent[]> {
  const connection = client ?? getDiscoveryPool();

  const result =
    await connection
      .query<ExistingPollContent>(`
        WITH recent AS (
          SELECT
            p."id",
            p."question"
          FROM public.polls p
          WHERE p."createdAt" >=
            NOW() - make_interval(
              days => $1::integer
            )
          ORDER BY p."id" DESC
          LIMIT $2
        )
        SELECT
          r."id",
          r."question",
          COALESCE(
            ARRAY_AGG(
              o."label"
              ORDER BY o."id"
            ) FILTER (
              WHERE o."id" IS NOT NULL
            ),
            ARRAY[]::text[]
          ) AS "options"
        FROM recent r
        LEFT JOIN public.poll_options o
          ON o."pollId" = r."id"
        GROUP BY r."id", r."question"
        ORDER BY r."id" DESC
      `, [
        POLL_DUPLICATE_POLICY
          .recentQuestionDays,
        POLL_DUPLICATE_POLICY
          .recentQuestionLimit,
      ]);

  return result.rows;
}

export async function checkPollDuplicate(
  content: GeneratedPollContent,
  client?: import("pg").PoolClient
): Promise<PollDuplicateResult> {
  const existing =
    await getRecentPollContent(client);

  for (const item of existing) {
    const result =
      comparePollContent(content, item);

    if (result.duplicate) {
      return result;
    }
  }

  return {
    duplicate: false,
    reason: null,
    existingPollId: null,
    similarity: 0,
  };
}
