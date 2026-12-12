import "server-only";

import {
  getDiscoveryPool,
} from "@/lib/discovery/sync/database";

import {
  AI_TRIVIA_SPORTS,
  AI_TRIVIA_DIFFICULTIES,
} from "./config";

import {
  generateSportsTrivia,
} from "./question-generator";

import {
  validateGenerationRequest,
  validateGeneratedTrivia,
} from "./question-validator";

import {
  assertUniqueTriviaBatch,
  createTriviaFingerprint,
  type HistoricalTriviaQuestion,
} from "./duplicate-checker";

import {
  verifyTriviaQuestion,
} from "./fact-verifier";

import {
  generateVerifiedTriviaImage,
} from "./verified-image-service";

import {
  renewTriviaJobLease,
  saveTriviaJobCheckpoint,
  TriviaJobError,
  type TriviaGenerationJob,
} from "./job-service";

import type {
  AITriviaSport,
  AITriviaDifficulty,
  GeneratedTriviaContent,
  TriviaGenerationRequest,
  TriviaFactVerification,
} from "./types";

type JobSettings = {
  revision: number;
  sports: AITriviaSport[];
  difficulties: AITriviaDifficulty[];
  singleDurationSeconds: number;
  quizDurationSeconds: number;
  singleQuestionReward: number;
  multipleQuizTotalReward: number;
  publicationHours: number;
  generateImages: boolean;
  timezone: string;
};

type VerifiedQuestion = TriviaFactVerification & {
  fingerprint: string;
  questionOrder: number;
  verifiedAt: string;
};

type VerifiedImage = Awaited<
  ReturnType<typeof generateVerifiedTriviaImage>
>;

type ImageManifest = {
  questions: Record<string, VerifiedImage>;
  cover: VerifiedImage | null;
};

function validInteger(
  value: unknown,
  minimum: number,
  maximum: number
): boolean {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= minimum &&
    value <= maximum
  );
}

function readJobSettings(
  job: TriviaGenerationJob
): JobSettings {
  const settings =
    JSON.parse(job.settingsSnapshot) as JobSettings;

  if (
    !settings ||
    settings.revision !== job.settingsRevision ||
    settings.timezone !== "Africa/Lagos" ||
    typeof settings.generateImages !== "boolean" ||
    !Array.isArray(settings.sports) ||
    !settings.sports.length ||
    !settings.sports.every(
      sport => AI_TRIVIA_SPORTS.includes(sport)
    ) ||
    !Array.isArray(settings.difficulties) ||
    !settings.difficulties.length ||
    !settings.difficulties.every(
      item => AI_TRIVIA_DIFFICULTIES.includes(item)
    ) ||
    !validInteger(
      settings.singleDurationSeconds, 10, 600
    ) ||
    !validInteger(
      settings.quizDurationSeconds, 30, 3600
    ) ||
    !validInteger(
      settings.singleQuestionReward, 0, 100
    ) ||
    !validInteger(
      settings.multipleQuizTotalReward, 0, 100
    ) ||
    !validInteger(
      settings.publicationHours, 1, 168
    )
  ) {
    throw new TriviaJobError(
      "INVALID_JOB_SETTINGS_SNAPSHOT"
    );
  }

  return settings;
}

async function loadHistoricalQuestions():
  Promise<HistoricalTriviaQuestion[]> {
  const result =
    await getDiscoveryPool()
      .query<HistoricalTriviaQuestion>(`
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

  return result.rows;
}

function buildExcludedQuestions(
  historical: HistoricalTriviaQuestion[]
): string[] {
  const questions: string[] = [];
  let characters = 0;

  for (const item of historical) {
    const question = item.question.trim();

    if (
      !question ||
      question.length > 1000
    ) {
      continue;
    }

    if (
      questions.length >= 50 ||
      characters + question.length > 12000
    ) {
      break;
    }

    questions.push(question);
    characters += question.length;
  }

  return questions;
}

function readVerifications(
  raw: string | null,
  content: GeneratedTriviaContent
): VerifiedQuestion[] {
  if (!raw) return [];

  const value: unknown = JSON.parse(raw);

  if (
    !Array.isArray(value) ||
    value.length > content.questions.length
  ) {
    throw new TriviaJobError(
      "INVALID_VERIFICATION_CHECKPOINT"
    );
  }

  for (const [index, item] of value.entries()) {
    if (
      !item ||
      item.verified !== true ||
      item.reason !== "EVIDENCE_SUPPORTED" ||
      item.questionOrder !== index + 1 ||
      item.fingerprint !== createTriviaFingerprint(
        content.questions[index].question
      ) ||
      !Array.isArray(item.sourceUrls) ||
      !item.sourceUrls.length ||
      !item.sourceUrls.every(
        (url: unknown) =>
          typeof url === "string" &&
          content.questions[index]
            .sourceUrls.includes(url)
      ) ||
      typeof item.verifiedAt !== "string" ||
      !Number.isFinite(Date.parse(item.verifiedAt))
    ) {
      throw new TriviaJobError(
        "INVALID_VERIFICATION_CHECKPOINT"
      );
    }
  }

  return value as VerifiedQuestion[];
}

import {
  isPublishableTriviaImage,
} from "./image-publication-policy";

function isVerifiedImage(
  value: unknown
): value is VerifiedImage {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return false;
  }

  const image =
    value as Record<string, unknown>;

  return (
    image.verified === true &&
    typeof image.imageUrl === "string" &&
    /^https:\/\/www\.sportyfanz\.com\/uploads\/sportyfanz\/trivia\/[0-9a-f-]{36}\.(jpg|png|webp)$/.test(
      image.imageUrl
    ) &&
    typeof image.fingerprint === "string" &&
    /^[0-9a-f]{64}$/.test(image.fingerprint) &&
    validInteger(image.sizeBytes, 1, 1048576) &&
    validInteger(image.width, 320, 1200) &&
    validInteger(image.height, 180, 675) &&
    typeof image.generationModel === "string" &&
    typeof image.verificationModel === "string" &&
    typeof image.verifiedAt === "string" &&
    Number.isFinite(Date.parse(image.verifiedAt))
  );
}

function readImageManifest(
  raw: string | null,
  content: GeneratedTriviaContent
): ImageManifest {
  if (!raw) {
    return {
      questions: {},
      cover: null,
    };
  }

  const manifest =
    JSON.parse(raw) as ImageManifest;

  if (
    !manifest ||
    !manifest.questions ||
    typeof manifest.questions !== "object" ||
    Array.isArray(manifest.questions)
  ) {
    throw new TriviaJobError(
      "INVALID_IMAGE_CHECKPOINT"
    );
  }

  const allowedKeys = new Set(
    content.questions.map(
      (_, index) => String(index + 1)
    )
  );

  for (const [key, image] of Object.entries(
    manifest.questions
  )) {
    if (
      !allowedKeys.has(key) ||
      !isVerifiedImage(image) ||
      !isPublishableTriviaImage(
        image,
        content.questions[Number(key) - 1]
      )
    ) {
      throw new TriviaJobError(
        "INVALID_IMAGE_CHECKPOINT"
      );
    }
  }

  if (
    manifest.cover !== null &&
    (
      content.format !== "MULTIPLE" ||
      !isVerifiedImage(manifest.cover) ||
      !isPublishableTriviaImage(manifest.cover)
    )
  ) {
    throw new TriviaJobError(
      "INVALID_COVER_CHECKPOINT"
    );
  }

  return manifest;
}

export class TriviaPipelineYield extends Error {
  constructor() {
    super("TRIVIA_PIPELINE_YIELD");
    this.name = "TriviaPipelineYield";
  }
}

export async function prepareTriviaGenerationJob(
  job: TriviaGenerationJob,
  options: {
    maxOperations?: number;
  } = {}
) {
  const maxOperations = options.maxOperations ?? 1;

  if (
    !Number.isSafeInteger(maxOperations) ||
    maxOperations < 1 ||
    maxOperations > 100
  ) {
    throw new TriviaJobError(
      "INVALID_WORKER_OPERATION_LIMIT"
    );
  }

  let operations = 0;

  const beginOperation = () => {
    if (operations >= maxOperations) {
      throw new TriviaPipelineYield();
    }

    operations++;
  };
  const settings = readJobSettings(job);

  const assertOwnership = async () => {
    await renewTriviaJobLease(job);
  };

  await assertOwnership();

  const historical =
    await loadHistoricalQuestions();

  const request: TriviaGenerationRequest = {
    format: job.format,
    questionCount: job.questionCount,
    sports: settings.sports,
    difficulties: settings.difficulties,
    excludedQuestions:
      buildExcludedQuestions(historical),
  };

  validateGenerationRequest(request);

  let content: GeneratedTriviaContent;

  let textModel = job.textModel;

  if (job.generatedContent) {
    content = validateGeneratedTrivia(
      JSON.parse(job.generatedContent),
      {
        ...request,
        excludedQuestions: [],
      }
    );
  } else {
    await saveTriviaJobCheckpoint(job, {
      stage: "GENERATING",
    });

    await assertOwnership();

    beginOperation();

    const generated =
      await generateSportsTrivia(request);

    content = generated.content;
    textModel = generated.model;

    await assertOwnership();

    await saveTriviaJobCheckpoint(job, {
      stage: "VALIDATING",
      generatedContent: JSON.stringify(content),
      textModel,
    });
  }

  await assertOwnership();

  assertUniqueTriviaBatch(
    content.questions,
    historical
  );

  await saveTriviaJobCheckpoint(job, {
    stage: "VERIFYING",
  });

  const verifications = readVerifications(
    job.verificationData,
    content
  );

  for (
    let index = verifications.length;
    index < content.questions.length;
    index++
  ) {
    await assertOwnership();

    const question = content.questions[index];

    beginOperation();

    const verification =
      await verifyTriviaQuestion(question);

    await assertOwnership();

    if (!verification.verified) {
      console.warn("[AI Trivia] Fact verification rejected", {
        jobId: job.id,
        questionOrder: index + 1,
        sport: question.sport,
        reason: verification.reason,
      });

      throw new TriviaJobError(
        "TRIVIA_FACT_VERIFICATION_FAILED"
      );
    }

    verifications.push({
      ...verification,
      questionOrder: index + 1,
      fingerprint: createTriviaFingerprint(
        question.question
      ),
      verifiedAt: new Date().toISOString(),
    });

    await saveTriviaJobCheckpoint(job, {
      stage: "VERIFYING",
      verificationData:
        JSON.stringify(verifications),
    });
  }

  const manifest = readImageManifest(
    job.imageManifest,
    content
  );

  if (settings.generateImages) {
    await saveTriviaJobCheckpoint(job, {
      stage: "GENERATING_IMAGES",
    });

    for (
      const [index, question]
      of content.questions.entries()
    ) {
      const key = String(index + 1);

      if (manifest.questions[key]) {
        continue;
      }

      await assertOwnership();

      beginOperation();

      const image =
        await generateVerifiedTriviaImage({
          generation: {
            kind: "QUESTION",
            sport: question.sport,
            prompt: question.imagePrompt,
          },

          verification: {
            kind: "QUESTION",
            question,
          },

          assertOwnership,
        });

      manifest.questions[key] = image;

      await saveTriviaJobCheckpoint(job, {
        stage: "GENERATING_IMAGES",
        imageManifest: JSON.stringify(manifest),
        imageModel: image.generationModel,
      });
    }

    if (
      content.format === "MULTIPLE" &&
      !manifest.cover
    ) {
      if (!content.coverImagePrompt) {
        throw new TriviaJobError(
          "MISSING_QUIZ_COVER_PROMPT"
        );
      }

      await assertOwnership();

      beginOperation();

      manifest.cover =
        await generateVerifiedTriviaImage({
          generation: {
            kind: "QUIZ_COVER",
            prompt: content.coverImagePrompt,
          },

          verification: {
            kind: "QUIZ_COVER",
            content,
          },

          assertOwnership,
        });

      await saveTriviaJobCheckpoint(job, {
        stage: "GENERATING_IMAGES",
        imageManifest: JSON.stringify(manifest),
        imageModel:
          manifest.cover.generationModel,
      });
    }
  }

  if (
    verifications.length !==
      content.questions.length
  ) {
    throw new TriviaJobError(
      "INCOMPLETE_FACT_VERIFICATION"
    );
  }

  if (settings.generateImages) {
    if (
      Object.keys(manifest.questions).length !==
        content.questions.length ||
      (
        content.format === "MULTIPLE" &&
        !manifest.cover
      )
    ) {
      throw new TriviaJobError(
        "INCOMPLETE_IMAGE_VERIFICATION"
      );
    }
  }

  await assertOwnership();

  await saveTriviaJobCheckpoint(job, {
    stage: "READY",
    generatedContent: JSON.stringify(content),
    verificationData: JSON.stringify(verifications),
    imageManifest: JSON.stringify(manifest),
    ...(textModel ? { textModel } : {}),
  });

  return {
    jobId: job.id,
    jobKey: job.jobKey,
    settings,
    content,
    verifications,
    images: manifest,
    ready: true as const,
  };
}
