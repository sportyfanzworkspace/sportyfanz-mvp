import "server-only";

import {
  registerVerifiedTriviaBankQuestion,
} from "./question-bank-service";


import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import {
  isAITriviaEnabled,
} from "./config";

import {
  TRIVIA_SETTINGS_KEY,
} from "./settings-service";

import {
  TriviaJobError,
  type TriviaGenerationJob,
} from "./job-service";

import {
  assertUniqueTriviaBatch,
  createTriviaFingerprint,
  type HistoricalTriviaQuestion,
} from "./duplicate-checker";

import type {
  prepareTriviaGenerationJob,
} from "./generation-pipeline";

import {
  isPublishableTriviaImage,
} from "./image-publication-policy";

type PreparedTrivia = Awaited<
  ReturnType<typeof prepareTriviaGenerationJob>
>;

export async function publishGeneratedTrivia(
  job: TriviaGenerationJob,
  prepared: PreparedTrivia
) {
  if (!isAITriviaEnabled()) {
    throw new TriviaJobError(
      "AUTOMATION_DISABLED"
    );
  }

  const {
    content,
    settings,
    verifications,
    images,
  } = prepared;

  if (
    prepared.ready !== true ||
    prepared.jobId !== job.id ||
    prepared.jobKey !== job.jobKey ||
    content.format !== job.format ||
    content.questions.length !== job.questionCount ||
    verifications.length !== job.questionCount
  ) {
    throw new TriviaJobError(
      "INVALID_PUBLICATION_CONTENT"
    );
  }

  if (
    (job.format === "SINGLE" &&
      job.questionCount !== 1) ||
    (job.format === "MULTIPLE" &&
      (
        job.questionCount < 2 ||
        job.questionCount > 20
      ))
  ) {
    throw new TriviaJobError(
      "INVALID_PUBLICATION_FORMAT"
    );
  }

  for (
    const [index, question]
    of content.questions.entries()
  ) {
    const verification = verifications[index];

    if (
      !verification ||
      verification.verified !== true ||
      verification.questionOrder !== index + 1 ||
      verification.fingerprint !==
        createTriviaFingerprint(question.question) ||
      !verification.sourceUrls.length
    ) {
      throw new TriviaJobError(
        "UNVERIFIED_PUBLICATION_QUESTION"
      );
    }

    if (
      settings.generateImages &&
      !isPublishableTriviaImage(
        images.questions[String(index + 1)],
        question
      )
    ) {
      throw new TriviaJobError(
        "UNVERIFIED_PUBLICATION_IMAGE"
      );
    }
  }

  if (
    settings.generateImages &&
    content.format === "MULTIPLE" &&
    !isPublishableTriviaImage(images.cover)
  ) {
    throw new TriviaJobError(
      "UNVERIFIED_PUBLICATION_COVER"
    );
  }

  const expectedImageKeys = new Set(
    content.questions.map(
      (_, index) => String(index + 1)
    )
  );

  const actualImageKeys =
    Object.keys(images.questions);

  if (
    actualImageKeys.some(
      key => !expectedImageKeys.has(key)
    ) ||
    (
      !settings.generateImages &&
      (
        actualImageKeys.length > 0 ||
        images.cover !== null
      )
    ) ||
    (
      content.format !== "MULTIPLE" &&
      images.cover !== null
    )
  ) {
    throw new TriviaJobError(
      "UNEXPECTED_PUBLICATION_IMAGES"
    );
  }

  if (
    settings.generateImages &&
    actualImageKeys.length !==
      content.questions.length
  ) {
    throw new TriviaJobError(
      "INCOMPLETE_PUBLICATION_IMAGES"
    );
  }

  const client =
    await getDiscoveryPool().connect();

  try {
    await client.query("BEGIN");

    // Serialize automated publication operations.
    await client.query(`
      SELECT pg_advisory_xact_lock(
        74924,
        12003
      )
    `);

    const automation =
      await client.query<{
        enabled: boolean;
      }>(`
        SELECT "enabled"
        FROM public.trivia_automation_settings
        WHERE "settingsKey" = $1
        FOR UPDATE
      `, [TRIVIA_SETTINGS_KEY]);

    if (!automation.rows[0]?.enabled) {
      throw new TriviaJobError(
        "AUTOMATION_DISABLED"
      );
    }

    const existing =
      await client.query<{
        id: number;
        questionId: number | null;
        quizId: number | null;
      }>(`
        SELECT
          "id",
          "questionId",
          "quizId"
        FROM public.trivia_automation_publications
        WHERE "jobId" = $1
      `, [job.id]);

    if (existing.rows[0]) {
      await client.query("COMMIT");

      return {
        published: true as const,
        alreadyPublished: true,
        publicationId: existing.rows[0].id,
        questionId: existing.rows[0].questionId,
        quizId: existing.rows[0].quizId,
      };
    }

    const locked =
      await client.query<{
        startsAt: Date;
        endsAt: Date;
        settingsSnapshot: string;
        generatedContent: string;
        verificationData: string;
        imageManifest: string;
      }>(`
        SELECT
          "startsAt",
          "endsAt",
          "settingsSnapshot",
          "generatedContent",
          "verificationData",
          "imageManifest"
        FROM public.trivia_generation_jobs
        WHERE
          "id" = $1
          AND "lockToken" = $2
          AND "status" = 'RUNNING'
          AND "stage" = 'READY'
          AND "lockExpiresAt" > clock_timestamp()
          AND "startsAt" > clock_timestamp()
        FOR UPDATE
      `, [
        job.id,
        job.lockToken,
      ]);

    const current = locked.rows[0];

    if (!current) {
      throw new TriviaJobError(
        "PUBLICATION_LEASE_INVALID"
      );
    }

    if (
      current.settingsSnapshot !==
        job.settingsSnapshot ||
      current.generatedContent !==
        JSON.stringify(content) ||
      current.verificationData !==
        JSON.stringify(verifications) ||
      current.imageManifest !==
        JSON.stringify(images)
    ) {
      throw new TriviaJobError(
        "PUBLICATION_CHECKPOINT_MISMATCH"
      );
    }

    // Check historical AI fingerprints without
    // limiting the search to recent questions.
    const fingerprints =
      verifications.map(
        item => item.fingerprint
      );

    const duplicate =
      await client.query(`
        SELECT "id"
        FROM public.trivia_question_verifications
        WHERE
          "verified" = true
          AND "questionId" IS NOT NULL
          AND "fingerprint" = ANY($1::text[])
        LIMIT 1
      `, [fingerprints]);

    if (duplicate.rowCount) {
      throw new TriviaJobError(
        "DUPLICATE_PUBLICATION_FINGERPRINT"
      );
    }

    const historical =
      await client.query<HistoricalTriviaQuestion>(`
        SELECT
          "id",
          "question",
          "optionA",
          "optionB",
          "optionC",
          "optionD",
          "correctOption"
        FROM public.trivia_questions
        ORDER BY "id" DESC
        LIMIT 10000
      `);

    assertUniqueTriviaBatch(
      content.questions,
      historical.rows
    );

    let quizId: number | null = null;
    let questionId: number | null = null;

    if (content.format === "MULTIPLE") {
      const quiz =
        await client.query<{ id: number }>(`
          INSERT INTO public.trivia_quizzes (
            "title",
            "description",
            "coverImageUrl",
            "status",
            "startsAt",
            "endsAt",
            "durationSeconds",
            "updatedAt"
          )
          VALUES (
            $1, $2, $3, 'ACTIVE',
            $4, $5, $6, NOW()
          )
          RETURNING "id"
        `, [
          content.title,
          content.description,
          settings.generateImages
            ? images.cover?.imageUrl ?? null
            : null,
          current.startsAt,
          current.endsAt,
          settings.quizDurationSeconds,
        ]);

      quizId = quiz.rows[0].id;
    }

    for (
      const [index, question]
      of content.questions.entries()
    ) {
      const verification = verifications[index];

      const image =
        images.questions[String(index + 1)];

      const inserted =
        await client.query<{ id: number }>(`
          INSERT INTO public.trivia_questions (
            "question",
            "optionA",
            "optionB",
            "optionC",
            "optionD",
            "correctOption",
            "pointsReward",
            "quizId",
            "questionOrder",
            "imageUrl",
            "explanation",
            "status",
            "startsAt",
            "endsAt",
            "durationSeconds",
            "updatedAt"
          )
          VALUES (
            $1, $2, $3, $4, $5,
            $6, $7, $8, $9, $10,
            $11, 'ACTIVE',
            $12, $13, $14, NOW()
          )
          RETURNING "id"
        `, [
          question.question,
          question.optionA,
          question.optionB,
          question.optionC,
          question.optionD,
          question.correctOption,
          quizId === null
            ? settings.singleQuestionReward
            : 0,
          quizId,
          quizId === null ? 0 : index + 1,
          settings.generateImages
            ? image?.imageUrl ?? null
            : null,
          question.explanation,
          current.startsAt,
          current.endsAt,
          quizId === null
            ? settings.singleDurationSeconds
            : null,
        ]);

      const insertedId =
        inserted.rows[0].id;

      if (quizId === null) {
        questionId = insertedId;
      }

      await client.query(`
        INSERT INTO
          public.trivia_question_verifications (
            "jobId",
            "questionOrder",
            "fingerprint",
            "sport",
            "difficulty",
            "topic",
            "verified",
            "reason",
            "sourceUrls",
            "questionId",
            "verifiedAt",
            "updatedAt"
          )
        VALUES (
          $1, $2, $3, $4, $5, $6,
          true, $7, $8, $9, $10, NOW()
        )
      `, [
        job.id,
        index + 1,
        verification.fingerprint,
        question.sport,
        question.difficulty,
        question.topic,
        verification.reason,
        JSON.stringify(
          verification.sourceUrls
        ),
        insertedId,
        verification.verifiedAt,
      ]);

      await registerVerifiedTriviaBankQuestion(
        client,
        insertedId
      );
    }

    const publication =
      await client.query<{ id: number }>(`
        INSERT INTO
          public.trivia_automation_publications (
            "jobId",
            "publicationKey",
            "format",
            "questionId",
            "quizId",
            "questionCount"
          )
        VALUES (
          $1, $2, $3, $4, $5, $6
        )
        RETURNING "id"
      `, [
        job.id,
        job.jobKey,
        content.format,
        questionId,
        quizId,
        content.questions.length,
      ]);

    const completed =
      await client.query(`
        UPDATE public.trivia_generation_jobs
        SET
          "status" = 'COMPLETED',
          "stage" = 'PUBLISHED',
          "completedAt" = clock_timestamp(),
          "lockToken" = NULL,
          "lockExpiresAt" = NULL,
          "heartbeatAt" = NULL,
          "nextRetryAt" = NULL,
          "lastErrorCode" = NULL,
          "updatedAt" = NOW()
        WHERE
          "id" = $1
          AND "lockToken" = $2
          AND "status" = 'RUNNING'
          AND "stage" = 'READY'
          AND "lockExpiresAt" > clock_timestamp()
          AND "startsAt" > clock_timestamp()
      `, [
        job.id,
        job.lockToken,
      ]);

    if (completed.rowCount !== 1) {
      throw new TriviaJobError(
        "PUBLICATION_COMPLETION_REJECTED"
      );
    }

    await client.query("COMMIT");

    return {
      published: true as const,
      alreadyPublished: false,
      publicationId: publication.rows[0].id,
      questionId,
      quizId,
    };

  } catch (error) {
    await client.query("ROLLBACK")
      .catch(() => {});

    throw error;

  } finally {
    client.release();
  }
}
