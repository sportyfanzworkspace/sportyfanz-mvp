import "server-only";

import {
  canonicalTriviaPhotoSource,
} from "./photo-identity-service";

import type {
  PreviewQuestion,
  TriviaImagePreview,
} from "./image-preview-policy";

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
  additionalCredits?: TriviaImageAttribution[];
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

  return readTriviaPhotoProvenance(
    image.provenance
  );
}

export function readTriviaPhotoProvenance(
  raw: unknown
): TriviaImageAttribution | null {
  if (
    !raw ||
    typeof raw !== "object"
  ) {
    return null;
  }

  if (Array.isArray(raw)) {
    if (
      raw.length < 1 ||
      raw.length > 4
    ) {
      return null;
    }

    const credits: TriviaImageAttribution[] = [];
    const sources = new Set<string>();

    for (const entry of raw) {
      if (
        !entry ||
        typeof entry !== "object" ||
        Array.isArray(entry)
      ) {
        return null;
      }

      const credit =
        readTriviaPhotoProvenance(entry);

      const sourceKey = credit
        ? canonicalTriviaPhotoSource(
            credit.sourceUrl
          )
        : null;

      if (
        !credit ||
        !sourceKey ||
        sources.has(sourceKey)
      ) {
        return null;
      }

      sources.add(sourceKey);

      credits.push({
        ...credit,
        modification:
          raw.length > 1
            ? "Resized and arranged in a photograph composition for SportyFanz."
            : credit.modification,
      });
    }

    return {
      ...credits[0],
      ...(credits.length > 1
        ? { additionalCredits: credits.slice(1) }
        : {}),
    };
  }

  const provenance =
    raw as Record<string, unknown>;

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
  kind: "QUESTION" | "QUIZ_COVER",
  previewOptions?: {
    questions: Map<number, PreviewQuestion>;
    previews: Map<number, TriviaImagePreview>;
    suppressedImageIds?: Set<number>;
  },
  suppressedImageIds?: Set<number>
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
        q."id" AS "targetId",
        q."quizId" AS "sourceQuizId",
        v."verified" AS "verificationApproved",
        p."quizId" AS "publishedQuizId",
        j."imageManifest",
        j."generatedContent",
        j."format" AS "generationFormat",
        j."questionCount" AS "generationQuestionCount",
        p."format" AS "publicationFormat",
        p."questionId" AS "publishedQuestionId",
        p."questionCount" AS "publicationQuestionCount",
        v."questionOrder" AS "verificationQuestionOrder",
        v."sport" AS "verificationSport"
      FROM "public"."trivia_questions" q
      LEFT JOIN "public"."trivia_question_verifications" v
        ON v."questionId" = q."id"
      LEFT JOIN "public"."trivia_generation_jobs" j
        ON j."id" = v."jobId"
      LEFT JOIN "public"."trivia_automation_publications" p
        ON p."jobId" = j."id"
      WHERE q."id" = ANY($1::integer[])
        AND (
          v."questionId" IS NOT NULL
          OR EXISTS (
            SELECT 1
            FROM "public"."trivia_automation_publications" owner
            WHERE owner."questionId" = q."id"
               OR owner."quizId" = q."quizId"
          )
          OR EXISTS (
            SELECT 1
            FROM "public"."trivia_question_bank" bank
            WHERE bank."questionId" = q."id"
          )
        )
    `
    : `
      SELECT
        p."quizId" AS "targetId",
        j."imageManifest"
      FROM "public"."trivia_automation_publications" p
      LEFT JOIN "public"."trivia_generation_jobs" j
        ON j."id" = p."jobId"
      WHERE p."quizId" = ANY($1::integer[])
        AND p."format" = 'MULTIPLE'
    `;

  const result = await pool.query<{
    targetId: number;
    sourceQuizId?: number | null;
    publishedQuizId?: number | null;
    verificationApproved?: boolean | null;
    imageManifest: string | null;
    generatedContent?: string | null;
    publicationFormat?: string;
    generationFormat?: string;
    generationQuestionCount?: number;
    publishedQuestionId?: number | null;
    publicationQuestionCount?: number;
    verificationQuestionOrder?: number;
    verificationSport?: string;
  }>(query, [ids]);

  const targetsById = new Map(
    eligible.map(target => [
      target.id,
      target,
    ])
  );

  // Load preview validation only when
  // requested by the standalone Trivia API.
  // Existing attribution consumers remain
  // unchanged.
  const previewPolicy =
    previewOptions && kind === "QUESTION"
      ? await import("./image-preview-policy")
      : null;

  for (const row of result.rows) {
    const target = targetsById.get(
      row.targetId
    );

    if (!target?.imageUrl) {
      continue;
    }

    const suppressedImages =
      suppressedImageIds ??
      previewOptions?.suppressedImageIds;

    if (
      kind === "QUESTION" &&
      (
        row.verificationApproved !== true ||
        !row.publicationFormat ||
        (
          row.publicationFormat === "SINGLE" &&
          (
            row.sourceQuizId !== null ||
            row.publishedQuestionId !== row.targetId
          )
        ) ||
        (
          row.publicationFormat === "MULTIPLE" &&
          (
            row.sourceQuizId == null ||
            row.publishedQuizId !== row.sourceQuizId
          )
        )
      )
    ) {
      suppressedImages?.add(row.targetId);
      previewOptions?.previews.delete(row.targetId);
      continue;
    }

    if (!row.imageManifest) {
      suppressedImages?.add(row.targetId);
      continue;
    }

    let manifest;

    try {
      manifest = JSON.parse(
        row.imageManifest
      );
    } catch (error) {
      if (!suppressedImages) {
        throw error;
      }

      suppressedImages.add(row.targetId);
      continue;
    }

    if (
      suppressedImages &&
      (
        !manifest ||
        typeof manifest !== "object" ||
        Array.isArray(manifest) ||
        !manifest.questions ||
        typeof manifest.questions !== "object" ||
        Array.isArray(manifest.questions)
      )
    ) {
      suppressedImages.add(row.targetId);
      continue;
    }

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
      suppressedImages?.add(row.targetId);
      continue;
    }

    if (suppressedImages) {
      const image = matching[0] as Record<
        string,
        unknown
      >;

      if (
        (
          kind === "QUESTION" &&
          (
            (
              row.publicationFormat === "SINGLE" &&
              (
                row.generationFormat !== "SINGLE" ||
                row.publishedQuestionId !== row.targetId ||
                row.publicationQuestionCount !== 1 ||
                row.generationQuestionCount !== 1 ||
                row.verificationQuestionOrder !== 1 ||
                Object.keys(manifest.questions).length !== 1 ||
                manifest.questions["1"] !== matching[0]
              )
            ) ||
            (
              row.publicationFormat === "MULTIPLE" &&
              (
                row.generationFormat !== "MULTIPLE" ||
                row.generationQuestionCount !==
                  row.publicationQuestionCount ||
                !Number.isInteger(
                  row.verificationQuestionOrder
                ) ||
                (row.verificationQuestionOrder ?? 0) < 1 ||
                (row.verificationQuestionOrder ?? 0) >
                  (row.generationQuestionCount ?? 0) ||
                manifest.questions[
                  String(row.verificationQuestionOrder)
                ] !== matching[0]
              )
            ) ||
            (
              row.publicationFormat !== "SINGLE" &&
              row.publicationFormat !== "MULTIPLE"
            )
          )
        ) ||
        image.verified !== true ||
        !["REAL_IMAGE", "INTERNAL_GRAPHIC", "GENERATIVE_AI"]
          .includes(String(image.sourceType)) ||
        (
          image.sourceType !== "REAL_IMAGE" &&
          image.provenance !== null
        )
      ) {
        suppressedImages.add(row.targetId);
        continue;
      }
    }

    if (
      previewPolicy &&
      previewOptions &&
      kind === "QUESTION"
    ) {
      const question =
        previewOptions.questions.get(
          row.targetId
        );

      if (
        question &&
        row.publicationFormat === "SINGLE" &&
        row.generationFormat === "SINGLE" &&
        row.publishedQuestionId === row.targetId &&
        row.publicationQuestionCount === 1 &&
        row.generationQuestionCount === 1 &&
        row.verificationQuestionOrder === 1 &&
        manifest?.questions &&
        typeof manifest.questions === "object" &&
        !Array.isArray(manifest.questions) &&
        Object.keys(manifest.questions).length === 1 &&
        manifest.questions["1"] === matching[0] &&
        row.generatedContent
      ) {
        try {
          const originalContent =
            JSON.parse(row.generatedContent);

          if (
            originalContent?.format === "SINGLE" &&
            Array.isArray(originalContent.questions) &&
            originalContent.questions.length === 1 &&
            originalContent.questions[0]?.sport ===
              row.verificationSport
          ) {
            const approvedPreview =
              previewPolicy.readApprovedTriviaImagePreview(
                matching[0],
                target.imageUrl,
                question,
                originalContent.questions[0]
              );

            if (approvedPreview) {
              previewOptions.previews.set(
                row.targetId,
                approvedPreview
              );
            }
          }
        } catch {
          // Missing or inconsistent preview context
          // must not prevent ordinary Trivia browsing.
          // Retain the generic preview instead.
        }
      }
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
      if (suppressedImages) {
        suppressedImages.add(row.targetId);

        previewOptions?.previews.delete(
          row.targetId
        );

        continue;
      }

      throw new Error(
        "INVALID_PUBLISHED_IMAGE_ATTRIBUTION"
      );
    }
  }

  return credits;
}
