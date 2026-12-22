import "server-only";

import {
  POLL_AUTOMATION_LIMITS,
  POLL_AUTOMATION_SPORTS,
  POLL_AUTOMATION_CATEGORIES,
} from "./config";

import {
  normalizePollText,
} from "./content-fingerprint";

import {
  canonicalNewsUrl,
  POLL_EVENT_WINDOWS,
} from "./event-candidate-service";

import {
  getScheduledPollEditorialAssignment,
} from "./scheduled-editorial-policy";

import {
  validatePollImageSelection,
} from "./image-subject-service";

import type {
  GeneratedPollContent,
  PollGenerationRequest,
} from "./types";

function reject(code: string): never {
  throw new Error(`POLL_VALIDATION:${code}`);
}

function validText(
  value: unknown,
  minimum: number,
  maximum: number
): value is string {
  return typeof value === "string" &&
    value.trim().length >= minimum &&
    value.length <= maximum &&
    !/[\u0000-\u001f\u007f]/.test(value) &&
    !/<[^>]+>/.test(value);
}

export function validateGeneratedPoll(
  content: GeneratedPollContent,
  request: PollGenerationRequest
): GeneratedPollContent {
  if (
    !content ||
    typeof content !== "object" ||
    !["AI", "TEMPLATE"].includes(content.source) ||
    !POLL_AUTOMATION_CATEGORIES.includes(
      content.category
    ) ||
    content.category !== request.category ||
    !POLL_AUTOMATION_SPORTS.includes(
      content.sport
    ) ||
    !request.sports.includes(content.sport)
  ) {
    reject("INVALID_CLASSIFICATION");
  }

  if (
    !validText(
      content.question,
      5,
      POLL_AUTOMATION_LIMITS.maxQuestionLength
    ) ||
    !normalizePollText(content.question) ||
    !content.question.trim().endsWith("?")
  ) {
    reject("INVALID_QUESTION");
  }

  if (
    content.description !== undefined &&
    !validText(
      content.description,
      0,
      POLL_AUTOMATION_LIMITS.maxDescriptionLength
    )
  ) {
    reject("INVALID_DESCRIPTION");
  }

  if (
    !Array.isArray(content.options) ||
    content.options.length <
      POLL_AUTOMATION_LIMITS.minOptions ||
    content.options.length >
      POLL_AUTOMATION_LIMITS.maxOptions ||
    !content.options.every(option =>
      validText(
        option,
        1,
        POLL_AUTOMATION_LIMITS.maxOptionLength
      )
    )
  ) {
    reject("INVALID_OPTIONS");
  }

  const normalizedOptions =
    content.options.map(normalizePollText);

  if (
    normalizedOptions.some(option => !option) ||
    new Set(normalizedOptions).size !==
      normalizedOptions.length
  ) {
    reject("DUPLICATE_OPTIONS");
  }

  const normalizedQuestion =
    normalizePollText(content.question);

  if (
    request.excludedQuestions.some(
      question =>
        normalizePollText(question) ===
        normalizedQuestion
    )
  ) {
    reject("DUPLICATE_QUESTION");
  }

  if (
    content.imagePrompt !== undefined &&
    !validText(content.imagePrompt, 1, 2000)
  ) {
    reject("INVALID_IMAGE_PROMPT");
  }

  if (!Array.isArray(content.sources)) {
    reject("INVALID_SOURCES");
  }

  if (
    JSON.stringify(content.sources) !==
    JSON.stringify(request.sources)
  ) {
    reject("SOURCE_EVIDENCE_CHANGED");
  }

  if (content.category === "SCHEDULED") {
    const assignment =
      request.scheduledEditorial;

    if (!assignment) {
      reject("SCHEDULED_EDITORIAL_ASSIGNMENT_REQUIRED");
    }

    const expected =
      getScheduledPollEditorialAssignment(
        assignment.slot
      );

    if (
      JSON.stringify(assignment) !==
        JSON.stringify(expected) ||
      request.matchEvidence
    ) {
      reject("INVALID_SCHEDULED_EDITORIAL_ASSIGNMENT");
    }

    if (assignment.requiresNewsEvidence) {
      if (
        content.sources.length !== 1 ||
        request.sports.length !== 1
      ) {
        reject("INVALID_SCHEDULED_NEWS_EVIDENCE");
      }

      const source = content.sources[0];

      if (
        !source ||
        typeof source.url !== "string" ||
        typeof source.title !== "string" ||
        !source.title.trim() ||
        source.title.length > 1000 ||
        typeof source.excerpt !== "string" ||
        source.excerpt.trim().length < 40 ||
        source.excerpt.length > 5000 ||
        typeof source.publishedAt !== "string" ||
        typeof source.retrievedAt !== "string"
      ) {
        reject("INVALID_SCHEDULED_NEWS_SOURCE");
      }

      try {
        if (
          canonicalNewsUrl(source.url) !== source.url
        ) {
          reject("INVALID_SCHEDULED_NEWS_URL");
        }
      } catch {
        reject("INVALID_SCHEDULED_NEWS_URL");
      }

      const publishedAt =
        Date.parse(source.publishedAt);

      const retrievedAt =
        Date.parse(source.retrievedAt);

      const now = Date.now();

      if (
        !Number.isFinite(publishedAt) ||
        !Number.isFinite(retrievedAt) ||
        publishedAt > retrievedAt ||
        retrievedAt > now ||
        now - publishedAt >
          POLL_EVENT_WINDOWS.newsAgeMinutes * 60000
      ) {
        reject("SCHEDULED_NEWS_EVIDENCE_EXPIRED");
      }

    } else if (content.sources.length !== 0) {
      reject("UNEXPECTED_SCHEDULED_EVIDENCE");
    }
  } else if (request.scheduledEditorial) {
    reject("UNEXPECTED_EDITORIAL_ASSIGNMENT");
  }

  const matchCategory = [
    "PRE_MATCH",
    "LIVE_MATCH",
    "POST_MATCH",
  ].includes(content.category);

  if (matchCategory) {
    const match = request.matchEvidence;
    const fixture = content.fixture;

    if (
      !match ||
      !fixture ||
      content.sport !== match.sport ||
      fixture.sport !== match.sport ||
      fixture.fixtureProvider !==
        match.fixtureProvider ||
      fixture.fixtureId !== match.fixtureId ||
      (fixture.competitionId ?? null) !==
        (match.competitionId ?? null)
    ) {
      reject("FIXTURE_IDENTITY_MISMATCH");
    }

    if (
      content.category === "PRE_MATCH" &&
      match.status !== "SCHEDULED"
    ) {
      reject("INVALID_PRE_MATCH_STATUS");
    }

    if (
      content.category === "LIVE_MATCH" &&
      !["LIVE", "HALF_TIME"].includes(match.status)
    ) {
      reject("INVALID_LIVE_MATCH_STATUS");
    }

    if (
      content.category === "POST_MATCH" &&
      (
        match.status !== "FINISHED" ||
        match.homeScore == null ||
        match.awayScore == null
      )
    ) {
      reject("INVALID_POST_MATCH_STATUS");
    }
  } else if (content.fixture !== undefined) {
    reject("UNEXPECTED_FIXTURE");
  }

  if (
    content.category === "BREAKING_NEWS" &&
    content.sources.length === 0
  ) {
    reject("NEWS_EVIDENCE_REQUIRED");
  }

  const normalized: GeneratedPollContent = {
    ...content,
    question: content.question.trim(),
    description:
      content.description?.trim() || undefined,
    options:
      content.options.map(option => option.trim()),
    imagePrompt:
      content.imagePrompt?.trim() || undefined,
  };

  // Legacy jobs have no imageSelection field.
  // Preserve their original content representation.
  if (content.imageSelection !== undefined) {
    normalized.imageSelection =
      validatePollImageSelection(
        content.imageSelection,
        normalized
      );
  }

  return normalized;
}
