import "server-only";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import {
  selectTriviaImageSubject,
  type ImageSubjectCandidate,
  type SelectedImageSubject,
} from "./image-subject-service";

import type {
  GeneratedTriviaQuestion,
} from "./types";

export type DiscoveryImageCandidate = {
  imageUrl: string;
  sourceUrl: string | null;
  credit: string | null;
  licenseVerified: false;
};

export async function findDiscoveryImageSubject(
  question: GeneratedTriviaQuestion
): Promise<SelectedImageSubject> {
  const pool = getDiscoveryPool();

  const result = await pool.query<
    ImageSubjectCandidate
  >(`
    WITH entities AS (
      SELECT
        'PLAYER'::text AS type,
        COALESCE(
          NULLIF(TRIM(p."displayName"), ''),
          CONCAT_WS(' ', p."firstName", p."lastName")
        ) AS name,
        s.name AS sport,
        p.id AS "discoveryId"
      FROM players p
      JOIN sports s ON s.id = p."sportId"
      WHERE p."isActive" = true
        AND p."publicationStatus" = 'PUBLISHED'
        AND s."isActive" = true
        AND LOWER(s.name) = LOWER($1)

      UNION ALL

      SELECT
        'TEAM'::text,
        t.name,
        s.name,
        t.id
      FROM teams t
      JOIN sports s ON s.id = t."sportId"
      WHERE t."isActive" = true
        AND t."publicationStatus" = 'PUBLISHED'
        AND s."isActive" = true
        AND LOWER(s.name) = LOWER($1)

      UNION ALL

      SELECT
        'STADIUM'::text,
        TRIM(t."stadiumName"),
        s.name,
        MIN(t.id)
      FROM teams t
      JOIN sports s ON s.id = t."sportId"
      WHERE t."isActive" = true
        AND t."publicationStatus" = 'PUBLISHED'
        AND s."isActive" = true
        AND LOWER(s.name) = LOWER($1)
        AND t."stadiumName" IS NOT NULL
        AND LENGTH(TRIM(t."stadiumName")) >= 4
      GROUP BY TRIM(t."stadiumName"), s.name

      UNION ALL

      SELECT
        'COMPETITION'::text,
        c.name,
        s.name,
        c.id
      FROM competitions c
      JOIN sports s ON s.id = c."sportId"
      WHERE c."isActive" = true
        AND c."publicationStatus" = 'PUBLISHED'
        AND s."isActive" = true
        AND LOWER(s.name) = LOWER($1)
    )
    SELECT type, name, sport, "discoveryId"
    FROM entities
    WHERE LENGTH(TRIM(name)) >= 4
      AND POSITION(
        LOWER(name) IN LOWER($2)
      ) > 0
    ORDER BY LENGTH(name) DESC
    LIMIT 51
  `, [
    question.sport,
    question.question,
  ]);

  // Avoid choosing a subject from truncated results.
  if (result.rows.length > 50) {
    return selectTriviaImageSubject(question, []);
  }

  return selectTriviaImageSubject(
    question,
    result.rows
  );
}

export async function getDiscoveryImageCandidates(
  subject: SelectedImageSubject
): Promise<DiscoveryImageCandidate[]> {
  if (
    !Number.isSafeInteger(subject.discoveryId) ||
    Number(subject.discoveryId) <= 0
  ) {
    return [];
  }

  const pool = getDiscoveryPool();

  let sql: string;

  switch (subject.type) {
    case "PLAYER":
      sql = `
        SELECT
          m."imageUrl",
          m."sourceUrl",
          m.credit,
          m."sortOrder" AS priority
        FROM player_media m
        JOIN players p ON p.id = m."playerId"
        JOIN sports s ON s.id = p."sportId"
        WHERE p.id = $1
          AND LOWER(s.name) = LOWER($2)
          AND s."isActive" = true
          AND p."isActive" = true
          AND p."publicationStatus" = 'PUBLISHED'
          AND m."isActive" = true

        UNION ALL

        SELECT
          p."avatarUrl",
          NULL::text,
          NULL::text,
          100000
        FROM players p
        JOIN sports s ON s.id = p."sportId"
        WHERE p.id = $1
          AND LOWER(s.name) = LOWER($2)
          AND s."isActive" = true
          AND p."isActive" = true
          AND p."publicationStatus" = 'PUBLISHED'
          AND p."avatarUrl" IS NOT NULL

        ORDER BY priority
        LIMIT 5
      `;
      break;

    case "TEAM":
      sql = `
        SELECT
          m."imageUrl",
          m."sourceUrl",
          m.credit,
          m."sortOrder" AS priority
        FROM team_media m
        JOIN teams t ON t.id = m."teamId"
        JOIN sports s ON s.id = t."sportId"
        WHERE t.id = $1
          AND LOWER(s.name) = LOWER($2)
          AND s."isActive" = true
          AND t."isActive" = true
          AND t."publicationStatus" = 'PUBLISHED'
          AND m."isActive" = true

        UNION ALL

        SELECT
          image.url,
          NULL::text,
          NULL::text,
          image.priority
        FROM teams t
        JOIN sports s ON s.id = t."sportId"
        CROSS JOIN LATERAL (
          VALUES
            (t."coverUrl", 100000),
            (t."logoUrl", 100001)
        ) AS image(url, priority)
        WHERE t.id = $1
          AND LOWER(s.name) = LOWER($2)
          AND s."isActive" = true
          AND t."isActive" = true
          AND t."publicationStatus" = 'PUBLISHED'
          AND image.url IS NOT NULL

        ORDER BY priority
        LIMIT 5
      `;
      break;

    case "COMPETITION":
      sql = `
        SELECT
          image.url AS "imageUrl",
          NULL::text AS "sourceUrl",
          NULL::text AS credit
        FROM competitions c
        JOIN sports s ON s.id = c."sportId"
        CROSS JOIN LATERAL (
          VALUES
            (c."coverUrl", 1),
            (c."logoUrl", 2)
        ) AS image(url, priority)
        WHERE c.id = $1
          AND LOWER(s.name) = LOWER($2)
          AND s."isActive" = true
          AND c."isActive" = true
          AND c."publicationStatus" = 'PUBLISHED'
          AND image.url IS NOT NULL
        ORDER BY image.priority
        LIMIT 5
      `;
      break;

    // A team photograph is not necessarily
    // a photograph of its stadium.
    case "STADIUM":
    default:
      return [];
  }

  const result = await pool.query<{
    imageUrl: string;
    sourceUrl: string | null;
    credit: string | null;
  }>(sql, [
    subject.discoveryId,
    subject.sport,
  ]);

  const seen = new Set<string>();

  return result.rows.flatMap(row => {
    try {
      const url = new URL(row.imageUrl);

      if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        url.port ||
        seen.has(url.href)
      ) {
        return [];
      }

      seen.add(url.href);

      return [{
        imageUrl: url.href,
        sourceUrl: row.sourceUrl,
        credit: row.credit,

        // Discovery records do not currently
        // establish image reuse rights.
        licenseVerified: false as const,
      }];
    } catch {
      return [];
    }
  });
}
