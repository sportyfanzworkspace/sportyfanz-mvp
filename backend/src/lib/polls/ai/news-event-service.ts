import "server-only";

import {
  getCachedNews,
  type HomeNewsStory,
} from "@/lib/news-feed";

import {
  isPollAutomationEnabled,
  POLL_AUTOMATION_SPORTS,
} from "./config";

import {
  getPollAutomationSettings,
} from "./settings-service";

import {
  registerPollEventCandidate,
  POLL_EVENT_WINDOWS,
  type PollEventInput,
} from "./event-candidate-service";

import type {
  PollAutomationSport,
} from "./types";

const SPORT_PATTERNS: Array<
  [PollAutomationSport, RegExp]
> = [
  [
    "American Football",
    /\b(nfl|super bowl|american football)\b/i,
  ],
  [
    "Table Tennis",
    /\b(table tennis|ping pong)\b/i,
  ],
  [
    "Football",
    /\b(football|soccer|premier league|champions league|la liga|serie a|bundesliga|ligue 1|fifa|uefa|afcon)\b/i,
  ],
  [
    "Basketball",
    /\b(basketball|nba|wnba|euroleague)\b/i,
  ],
  [
    "Cricket",
    /\b(cricket|ipl|the ashes|t20)\b/i,
  ],
  [
    "Tennis",
    /\b(tennis|wimbledon|atp|wta|roland garros)\b/i,
  ],
  [
    "Rugby",
    /\b(rugby|six nations)\b/i,
  ],
  [
    "Baseball",
    /\b(baseball|mlb)\b/i,
  ],
  [
    "Volleyball",
    /\bvolleyball\b/i,
  ],
  [
    "Boxing",
    /\b(boxing|heavyweight title)\b/i,
  ],
  [
    "Athletics",
    /\b(athletics|marathon|sprint champion)\b/i,
  ],
  [
    "Swimming",
    /\b(swimming|swimmer)\b/i,
  ],
  [
    "Hockey",
    /\b(hockey|nhl)\b/i,
  ],
  [
    "Badminton",
    /\bbadminton\b/i,
  ],
  [
    "Golf",
    /\b(golf|pga|ryder cup)\b/i,
  ],
  [
    "Handball",
    /\bhandball\b/i,
  ],
  [
    "Motorsport",
    /\b(formula 1|formula one|f1|motogp|motorsport|grand prix)\b/i,
  ],
];

export function classifyPollNewsSport(
  story: HomeNewsStory
): PollAutomationSport | null {
  const category = story.category.trim();

  if (category === "Formula 1") {
    return "Motorsport";
  }

  const direct = POLL_AUTOMATION_SPORTS.find(
    sport =>
      sport.toLowerCase() ===
      category.toLowerCase()
  );

  if (direct) return direct;

  const combined = [
    story.title,
    story.summary.slice(0, 1500),
  ].join(" ");

  const matches = SPORT_PATTERNS
    .filter(([, pattern]) =>
      pattern.test(combined)
    )
    .map(([sport]) => sport);

  // Resolve specific sport names before generic
  // football and tennis matches.
  if (matches.includes("American Football")) {
    return "American Football";
  }

  if (matches.includes("Table Tennis")) {
    return "Table Tennis";
  }

  return matches.length === 1
    ? matches[0]
    : null;
}

export function isSignificantPollNews(
  story: HomeNewsStory
): boolean {
  const title = story.title;

  // Exclude speculative and low-information items.
  if (
    /\b(rumou?rs?|gossip|could|might|reportedly|predicted|preview|live blog|watch live|how to watch|betting|odds)\b/i
      .test(title)
  ) {
    return false;
  }

  // Avoid generating engagement polls around
  // tragedies or sensitive personal allegations.
  if (
    /\b(dies|dead|death|killed|fatal|abuse|assault|rape|arrested|suicide|tragedy)\b/i
      .test(title)
  ) {
    return false;
  }

  // Conservative significance heuristic.
  // Final factual verification happens later.
  return /\b(signs?|signed|appoints?|appointed|sacked|dismissed|resigns?|resigned|retires?|retired|wins?|won|champions?|qualifies?|qualified|eliminated|record-breaking|world record|announces?|announced|confirmed|clinches?|secures?)\b/i
    .test(title);
}

export function buildPollNewsEvent(
  story: HomeNewsStory,
  retrievedAt: string,
  now = Date.now()
): PollEventInput | null {
  if (
    !["BBC Sport", "Sky Sports"]
      .includes(story.source) ||
    !story.publishedAt ||
    !story.title.trim() ||
    story.title.length > 1000 ||
    story.summary.trim().length < 40 ||
    !isSignificantPollNews(story)
  ) {
    return null;
  }

  const published =
    Date.parse(story.publishedAt);

  const retrieved =
    Date.parse(retrievedAt);

  if (
    !Number.isFinite(published) ||
    !Number.isFinite(retrieved) ||
    published > retrieved ||
    retrieved > now ||
    now - retrieved > 15 * 60000 ||
    now - published >
      POLL_EVENT_WINDOWS.newsAgeMinutes *
      60000
  ) {
    return null;
  }

  const sport =
    classifyPollNewsSport(story);

  if (!sport) return null;

  const expiresAt =
    published +
    POLL_EVENT_WINDOWS.newsAgeMinutes *
    60000;

  if (expiresAt <= now + 2 * 60000) {
    return null;
  }

  return {
    category: "BREAKING_NEWS",
    sport,
    eventType: "SIGNIFICANT_SPORTS_NEWS",
    eventAt:
      new Date(published).toISOString(),
    expiresAt:
      new Date(expiresAt).toISOString(),
    newsEvidence: {
      url: story.link,
      title: story.title.trim(),
      excerpt:
        story.summary.trim().slice(0, 5000),
      retrievedAt:
        new Date(retrieved).toISOString(),
    },
  };
}

export async function detectPollNewsEvents() {
  if (!isPollAutomationEnabled()) {
    return {
      enabled: false,
      scannedStories: 0,
      registeredEvents: 0,
      rejectedStories: 0,
    };
  }

  const settings =
    await getPollAutomationSettings();

  if (
    !settings.enabled ||
    settings.breakingPollsPerDay === 0
  ) {
    return {
      enabled: false,
      scannedStories: 0,
      registeredEvents: 0,
      rejectedStories: 0,
    };
  }

  const news = await getCachedNews();

  let scannedStories = 0;
  let registeredEvents = 0;
  let rejectedStories = 0;

  const seenTitles = new Set<string>();

  for (const story of news.stories.slice(0, 40)) {
    scannedStories += 1;

    const event = buildPollNewsEvent(
      story,
      news.updatedAt
    );

    if (
      !event ||
      !settings.sports.includes(event.sport)
    ) {
      rejectedStories += 1;
      continue;
    }

    const titleKey = story.title
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();

    if (seenTitles.has(titleKey)) {
      rejectedStories += 1;
      continue;
    }

    seenTitles.add(titleKey);

    try {
      const result =
        await registerPollEventCandidate(event);

      if (result.registered) {
        registeredEvents += 1;
      }
    } catch {
      rejectedStories += 1;
    }
  }

  return {
    enabled: true,
    scannedStories,
    registeredEvents,
    rejectedStories,
  };
}
