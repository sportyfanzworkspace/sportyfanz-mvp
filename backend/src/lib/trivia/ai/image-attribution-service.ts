import "server-only";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

export type TriviaImageAttribution = {
  author: string;
  title: string;
  sourceUrl: string;
  license: string;
  licenseUrl: string;
  modification: string;
};

type ImageTarget = {
  id: number;
  imageUrl: string | null;
};

const LICENSES: Record<string, string> = {
  "CC BY 4.0":
    "https://creativecommons.org/licenses/by/4.0/",
  "CC BY 3.0":
    "https://creativecommons.org/licenses/by/3.0/",
  "CC0":
    "https://creativecommons.org/publicdomain/zero/1.0/",
};

function safeSourceUrl(
  value: unknown
): string | null {
  if (
    typeof value !== "string" ||
    value.length > 2000
  ) {
    return null;
  }

  try {
    const url = new URL(value);

    if (
      url.protocol !== "https:" ||
      url.hostname !== "commons.wikimedia.org" ||
      url.username ||
      url.password ||
      url.port ||
      !url.pathname.startsWith("/wiki/File:")
    ) {
      return null;
    }

    return url.toString();
  } catch {
    return null;
  }
}

function safeText(
  value: unknown
): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= 1000 &&
    !/[<>\u0000-\u001f\u007f]/.test(value)
  );
}

export function readPublicImageAttribution(
  value: unknown,
  expectedImageUrl: string
): TriviaImageAttribution | null {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return null;
  }

  const image =
    value as Record<string, unknown>;

  if (
    image.verified !== true ||
    image.sourceType !== "REAL_IMAGE" ||
    image.imageUrl !== expectedImageUrl ||
    !image.provenance ||
    typeof image.provenance !== "object"
  ) {
    return null;
  }

  const provenance =
    image.provenance as Record<string, unknown>;

  if (
    provenance.provider !== "WIKIMEDIA_COMMONS" ||
    !safeText(provenance.author) ||
    !safeText(provenance.title) ||
    !safeText(provenance.license) ||
    typeof provenance.licenseUrl !== "string"
  ) {
    return null;
  }

  const licenseUrl =
    LICENSES[provenance.license];

  if (
    !Object.prototype.hasOwnProperty.call(
      LICENSES,
      provenance.license
    ) ||
    !licenseUrl ||
    provenance.licenseUrl
      .replace(/^http:/, "https:")
      .replace(/\/?$/, "/") !== licenseUrl
  ) {
    return null;
  }

  const sourceUrl = safeSourceUrl(
    provenance.sourceUrl
  );

  if (!sourceUrl) {
    return null;
  }

  return {
    author: provenance.author,
    title: provenance.title,
    sourceUrl,
    license: provenance.license,
    licenseUrl,
    modification:
      "Resized, formatted and potentially cropped for SportyFanz.",
  };
}

export async function getTriviaImageAttributions(
  targets: ImageTarget[],
  kind: "QUESTION" | "QUIZ_COVER"
): Promise<Map<number, TriviaImageAttribution>> {
  const credits =
    new Map<number, TriviaImageAttribution>();

  const eligible = targets.filter(
    target => Boolean(target.imageUrl)
  );

  if (!eligible.length) {
    return credits;
  }

  const ids = [
    ...new Set(
      eligible.map(target => target.id)
    ),
  ];

  if (
    ids.some(
      id =>
        !Number.isSafeInteger(id) ||
        id <= 0 ||
        id > 2147483647
    )
  ) {
    throw new Error(
      "INVALID_TRIVIA_ATTRIBUTION_ID"
    );
  }

  const pool = getDiscoveryPool();

  const query = kind === "QUESTION"
    ? `
      SELECT
        v."questionId" AS "targetId",
        j."imageManifest"
      FROM "public"."trivia_question_verifications" v
      INNER JOIN "public"."trivia_generation_jobs" j
        ON j."id" = v."jobId"
      INNER JOIN "public"."trivia_automation_publications" p
        ON p."jobId" = j."id"
      WHERE v."questionId" = ANY($1::integer[])
        AND v."verified" = true
    `
    : `
      SELECT
        p."quizId" AS "targetId",
        j."imageManifest"
      FROM "public"."trivia_automation_publications" p
      INNER JOIN "public"."trivia_generation_jobs" j
        ON j."id" = p."jobId"
      WHERE p."quizId" = ANY($1::integer[])
        AND p."format" = 'MULTIPLE'
    `;

  const result = await pool.query<{
    targetId: number;
    imageManifest: string | null;
  }>(query, [ids]);

  const targetsById = new Map(
    eligible.map(target => [
      target.id,
      target,
    ])
  );

  for (const row of result.rows) {
    const target = targetsById.get(
      row.targetId
    );

    if (!target?.imageUrl) {
      continue;
    }

    if (!row.imageManifest) {
      continue;
    }

    const manifest = JSON.parse(
      row.imageManifest
    );

    const candidates =
      kind === "QUESTION"
        ? Object.values(
            manifest?.questions ?? {}
          )
        : [manifest?.cover];

    const matching = candidates.filter(
      candidate =>
        candidate &&
        typeof candidate === "object" &&
        "imageUrl" in candidate &&
        candidate.imageUrl === target.imageUrl
    );

    if (matching.length !== 1) {
      continue;
    }

    const attribution =
      readPublicImageAttribution(
        matching[0],
        target.imageUrl
      );

    if (attribution) {
      credits.set(
        row.targetId,
        attribution
      );
    } else if (
      matching[0] &&
      typeof matching[0] === "object" &&
      "sourceType" in matching[0] &&
      matching[0].sourceType === "REAL_IMAGE"
    ) {
      throw new Error(
        "INVALID_PUBLISHED_IMAGE_ATTRIBUTION"
      );
    }
  }

  return credits;
}
