import "server-only";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import {
  containsPollImageSubject,
  normalizePollImageSubject,
  POLL_REAL_IMAGE_SUBJECT_TYPES,
  type PollRealImageSubjectType,
  type PollImageSubject,
} from "./image-subject-service";

import type {
  GeneratedPollContent,
} from "./types";

export async function findPollDiscoverySubjects(
  content: GeneratedPollContent
): Promise<PollImageSubject[]> {
  const pool = getDiscoveryPool();

  const result = await pool.query<{
    type: string;
    name: string;
  }>(`
    WITH entities AS (
      SELECT
        'PLAYER'::text AS type,
        COALESCE(
          NULLIF(TRIM(p."displayName"), ''),
          CONCAT_WS(
            ' ',
            p."firstName",
            p."lastName"
          )
        ) AS name
      FROM players p
      JOIN sports s ON s.id = p."sportId"
      WHERE p."isActive" = true
        AND p."publicationStatus" = 'PUBLISHED'
        AND s."isActive" = true
        AND LOWER(s.name) = LOWER($1)

      UNION

      SELECT
        'TEAM'::text,
        t.name
      FROM teams t
      JOIN sports s ON s.id = t."sportId"
      WHERE t."isActive" = true
        AND t."publicationStatus" = 'PUBLISHED'
        AND s."isActive" = true
        AND LOWER(s.name) = LOWER($1)

      UNION

      SELECT
        'STADIUM'::text,
        TRIM(t."stadiumName")
      FROM teams t
      JOIN sports s ON s.id = t."sportId"
      WHERE t."isActive" = true
        AND t."publicationStatus" = 'PUBLISHED'
        AND s."isActive" = true
        AND LOWER(s.name) = LOWER($1)
        AND t."stadiumName" IS NOT NULL

      UNION

      SELECT
        'COMPETITION'::text,
        c.name
      FROM competitions c
      JOIN sports s ON s.id = c."sportId"
      WHERE c."isActive" = true
        AND c."publicationStatus" = 'PUBLISHED'
        AND s."isActive" = true
        AND LOWER(s.name) = LOWER($1)
    )
    SELECT type, name
    FROM entities
    WHERE LENGTH(TRIM(name)) >= 3
      AND POSITION(
        LOWER(name) IN LOWER($2)
      ) > 0
    ORDER BY LENGTH(name) DESC
    LIMIT 51
  `, [
    content.sport,
    [content.question, ...content.options].join(" "),
  ]);

  if (result.rows.length > 50) {
    throw new Error(
      "AMBIGUOUS_DISCOVERY_SUBJECTS"
    );
  }

  const subjects =
    new Map<string, PollImageSubject>();

  const searchableText = [
    content.question,
    ...content.options,
  ].join(" ");

  for (const candidate of result.rows) {
    if (
      typeof candidate.name !== "string" ||
      !POLL_REAL_IMAGE_SUBJECT_TYPES.includes(
        candidate.type as PollRealImageSubjectType
      )
    ) {
      continue;
    }

    const name = candidate.name.trim();

    if (
      name.length < 3 ||
      name.length > 160 ||
      !/^[\p{L}\p{M}\p{N} .’'&()\-]+$/u.test(name) ||
      !containsPollImageSubject(
        searchableText,
        name
      )
    ) {
      continue;
    }

    const subject: PollImageSubject = {
      type:
        candidate.type as PollRealImageSubjectType,
      name,
      sport: content.sport,
    };

    const key = [
      subject.type,
      normalizePollImageSubject(subject.name),
    ].join(":");

    subjects.set(key, subject);
  }

  return Array.from(subjects.values());
}
