import "server-only";

import {
  validateGeneratedPoll,
} from "./poll-validator";

import {
  normalizePollText,
} from "./content-fingerprint";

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
  sport: PollAutomationSport
): Template[] {
  return [
    {
      question:
        `What makes ${sport} most exciting for you?`,
      options: [
        "Individual brilliance",
        "Team or tactical performance",
        "Unexpected results",
        "The atmosphere",
      ],
    },
    {
      question:
        `What matters most when choosing a ${sport} event to follow?`,
      options: [
        "Favourite athletes or teams",
        "Importance of the event",
        "Competitive quality",
        "Entertainment value",
      ],
    },
    {
      question:
        `Which type of ${sport} content do you enjoy most?`,
      options: [
        "Live event coverage",
        "Expert analysis",
        "Athlete interviews",
        "Highlights",
      ],
    },
    {
      question:
        `What quality do you admire most in ${sport} athletes?`,
      options: [
        "Technical skill",
        "Consistency",
        "Mental strength",
        "Sportsmanship",
      ],
    },
    {
      question:
        `What would improve your experience as a ${sport} fan?`,
      options: [
        "Better event coverage",
        "More fan discussions",
        "More athlete insights",
        "More interactive challenges",
      ],
    },
  ];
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

    return validateGeneratedPoll(content, request);
  };

  if (request.category === "SCHEDULED") {
    if (match) return null;

    for (const sport of request.sports) {
      for (
        const template of scheduledTemplates(sport)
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
        `What is your main expectation for ${fixture}?`,
      options: [
        "A closely contested match",
        `${match.homeTeam} dominance`,
        `${match.awayTeam} dominance`,
        "An unexpected outcome",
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
        `How would you rate the entertainment value of ${fixture}?`,
      options: [
        "Excellent",
        "Good",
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
