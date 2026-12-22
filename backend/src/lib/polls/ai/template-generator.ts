import "server-only";

import {
  validateGeneratedPoll,
} from "./poll-validator";

import {
  getPollEditorialRejections,
} from "./editorial-policy";

import {
  normalizePollText,
} from "./content-fingerprint";

import type {
  PollScheduledTopic,
} from "./scheduled-editorial-policy";

import type {
  GeneratedPollContent,
  PollGenerationRequest,
  PollAutomationSport,
} from "./types";

type Template = {
  question: string;
  options: string[];
};

function scheduledTemplates(
  sport: PollAutomationSport,
  topic: PollScheduledTopic
): Template[] {
  switch (topic) {
    case "PLAYERS_CLUBS_RIVALRIES":
      return [
        {
          question:
            `What makes a ${sport} rivalry unforgettable?`,
          options: [
            "Passionate fans",
            "Legendary athletes",
            "Historic encounters",
            "Dramatic finishes",
          ],
        },
        {
          question:
            `What makes a ${sport} athlete a true legend?`,
          options: [
            "Consistency",
            "Major achievements",
            "Leadership",
            "Influence on fans",
          ],
        },
      ];

    case "FAN_EXPERIENCE":
      return [
        {
          question:
            `How do you prefer watching ${sport}?`,
          options: [
            "At the venue",
            "At home",
            "With friends",
            "At a fan viewing centre",
          ],
        },
        {
          question:
            `What hurts most when watching ${sport}?`,
          options: [
            "Losing to a rival",
            "Losing a final",
            "A controversial defeat",
            "Missing a great comeback",
          ],
        },
      ];

    case "FUN_DEBATE":
      return [
        {
          question:
            `What matters more in ${sport}: talent or hard work?`,
          options: [
            "Natural talent",
            "Hard work",
            "Both equally",
          ],
        },
        {
          question:
            `Which ${sport} moment gives you the biggest thrill?`,
          options: [
            "A dramatic comeback",
            "An underdog victory",
            "A brilliant individual performance",
            "A record-breaking moment",
          ],
        },
      ];

    case "TRENDING_NEWS":
      // Never fabricate a generic news fallback.
      return [];

    default:
      return [];
  }
}

export function generateTemplatePoll(
  request: PollGenerationRequest
): GeneratedPollContent | null {
  const excluded = new Set(
    request.excludedQuestions.map(normalizePollText)
  );

  const match = request.matchEvidence;

  const build = (
    sport: PollAutomationSport,
    template: Template
  ): GeneratedPollContent | null => {
    if (
      excluded.has(
        normalizePollText(template.question)
      )
    ) {
      return null;
    }

    const content: GeneratedPollContent = {
      source: "TEMPLATE",
      category: request.category,
      sport,
      question: template.question,
      options: template.options,
      imagePrompt:
        `Original editorial ${sport} illustration, ` +
        "4:3 composition, no text or logos.",
      fixture: match
        ? {
            sport: match.sport,
            fixtureProvider: match.fixtureProvider,
            fixtureId: match.fixtureId,
            competitionId: match.competitionId,
          }
        : undefined,
      sources: request.sources,
    };

    // Skip unsuitable fallback candidates rather
    // than publishing non-compliant content.
    if (
      getPollEditorialRejections(content).length > 0
    ) {
      return null;
    }

    return validateGeneratedPoll(content, request);
  };

  if (request.category === "SCHEDULED") {
    if (match || !request.scheduledEditorial) {
      return null;
    }

    if (request.scheduledEditorial.requiresNewsEvidence) {
      return null;
    }

    for (const sport of request.sports) {
      for (
        const template of scheduledTemplates(
          sport,
          request.scheduledEditorial.topic
        )
      ) {
        const content = build(sport, template);

        if (content) return content;
      }
    }

    return null;
  }

  // News-driven content requires a subject-specific
  // question. Do not fabricate a generic news fallback.
  if (request.category === "BREAKING_NEWS") {
    return null;
  }

  if (!match) return null;

  const fixture =
    `${match.homeTeam} vs ${match.awayTeam}`;

  const templates: Template[] = [];

  if (request.category === "PRE_MATCH") {
    templates.push({
      question:
        `Which team has the stronger squad in ${fixture}?`,
      options: [
        match.homeTeam,
        match.awayTeam,
        "Both teams equally",
      ],
    });
  }

  if (request.category === "LIVE_MATCH") {
    templates.push({
      question:
        `Which team has impressed you more in ${fixture}?`,
      options: [
        match.homeTeam,
        match.awayTeam,
        "Both teams equally",
        "Neither team",
      ],
    });
  }

  if (request.category === "POST_MATCH") {
    templates.push({
      question:
        `How entertaining was ${fixture}?`,
      options: [
        "Absolutely thrilling",
        "Enjoyable",
        "Average",
        "Disappointing",
      ],
    });
  }

  for (const template of templates) {
    const content = build(match.sport, template);

    if (content) return content;
  }

  return null;
}
