import "server-only";

import { getCachedNews } from "@/lib/news-feed";

import {
  validateTriviaSourceUrl,
} from "./trusted-sources";

import type { AITriviaSport } from "./types";

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ARTICLE_AGE_MS = 7 * DAY_MS;
const MAX_CANDIDATES = 8;

export type RecentTriviaCandidate = {
  sport: AITriviaSport;
  url: string;
  publishedAt: string;
  priority: number;
};

const SPORT_PATTERNS: Record<AITriviaSport, RegExp> = {
  Football:
    /\b(football|soccer|premier league|champions league|la liga|serie a|bundesliga|ligue 1|afcon|fifa|uefa)\b/i,

  Basketball:
    /\b(basketball|nba|wnba|fiba|euroleague)\b/i,

  Cricket:
    /\b(cricket|wickets?|innings|test match|t20|odi|icc|ashes)\b/i,

  Tennis:
    /\b(tennis|wimbledon|atp|wta|roland garros|davis cup)\b/i,

  Rugby:
    /\b(rugby|six nations|super rugby)\b/i,

  Volleyball:
    /\b(volleyball|fivb)\b/i,

  Baseball:
    /\b(baseball|mlb|world series|home runs?)\b/i,

  Boxing:
    /\b(boxing|boxer|heavyweight|welterweight|wbc|wba|ibf)\b/i,

  Athletics:
    /\b(athletics|marathon|sprinting|diamond league|world athletics)\b/i,

  Swimming:
    /\b(swimming|swimmer|freestyle|breaststroke|backstroke)\b/i,

  Hockey:
    /\b(hockey|nhl|stanley cup)\b/i,

  "Table Tennis":
    /\b(table tennis|ittf|ping pong)\b/i,

  Badminton:
    /\b(badminton|bwf|thomas cup|uber cup)\b/i,

  Golf:
    /\b(golf|golfer|pga tour|ryder cup|augusta)\b/i,

  Handball:
    /\b(handball|ihf)\b/i,

  Motorsport:
    /\b(motorsport|formula\s*1|f1|grand prix|motogp|nascar|indycar)\b/i,

  "American Football":
    /\b(american football|nfl|super bowl|touchdown|quarterback)\b/i,
};

const RESULT_PATTERN =
  /\b(won|wins|beat|beats|beaten|defeat(?:ed|s)?|victory|victories|final score|full.time|scored|scores|clinched|triumphed|drew|drawn|held to a draw|knocked out|match report|race winner|finished first|completed|completes|hat.trick|clean sheet)\b|\b\d{1,3}\s*[-–]\s*\d{1,3}\b/i;

const PREVIEW_PATTERN =
  /\b(preview|predictions?|transfer rumours?|transfer dilemmas?|transfer targets?|potential signing|predicted line.?up|expected line.?up|upcoming fixtures?|venues, dates and squads|how to watch|could sign|could join|set to face|odds|betting tips)\b/i;

const SPORT_PATHS: Record<string, AITriviaSport> = {
  football: "Football",
  basketball: "Basketball",
  cricket: "Cricket",
  tennis: "Tennis",
  rugby: "Rugby",
  "rugby-union": "Rugby",
  "rugby-league": "Rugby",
  volleyball: "Volleyball",
  baseball: "Baseball",
  boxing: "Boxing",
  athletics: "Athletics",
  swimming: "Swimming",
  hockey: "Hockey",
  "ice-hockey": "Hockey",
  "table-tennis": "Table Tennis",
  badminton: "Badminton",
  golf: "Golf",
  handball: "Handball",
  formula1: "Motorsport",
  "formula-1": "Motorsport",
  motorsport: "Motorsport",
  "american-football": "American Football",
  nfl: "American Football",
};

function classifyArticlePath(
  value: string
): AITriviaSport | null {
  try {
    const parts = new URL(value)
      .pathname
      .toLowerCase()
      .split("/")
      .filter(Boolean);

    const category =
      parts[0] === "sport"
        ? parts[1]
        : parts[0];

    return SPORT_PATHS[category] ?? null;
  } catch {
    return null;
  }
}

export function classifyRecentTriviaSport(
  title: string,
  category: string,
  summary: string,
  sports: readonly AITriviaSport[]
): AITriviaSport | null {
  const normalize = (value: string) =>
    value.trim().toLowerCase();

  const normalizedCategory = normalize(category);

  const allSports =
    Object.keys(SPORT_PATTERNS) as AITriviaSport[];

  const headlineContext = [title, category].join(" ");

  // Resolve overlapping sports before generic categories.
  const specificSports = (
    ["American Football", "Table Tennis"] as const
  ).filter(
    sport => SPORT_PATTERNS[sport].test(headlineContext)
  );

  if (specificSports.length > 1) return null;

  if (specificSports.length === 1) {
    return sports.includes(specificSports[0])
      ? specificSports[0]
      : null;
  }

  const direct = allSports.find(
    sport => normalize(sport) === normalizedCategory
  );

  if (direct) {
    return sports.includes(direct) ? direct : null;
  }

  if (normalizedCategory === "formula 1") {
    return sports.includes("Motorsport")
      ? "Motorsport"
      : null;
  }

  const text = [
    title,
    category,
    summary.slice(0, 1500),
  ].join(" ");

  const matches = allSports.filter(
    sport => SPORT_PATTERNS[sport].test(text)
  );

  const resolved = matches.filter(sport => {
    if (
      sport === "Football" &&
      matches.includes("American Football")
    ) {
      return false;
    }

    if (
      sport === "Tennis" &&
      matches.includes("Table Tennis")
    ) {
      return false;
    }

    return true;
  });

  return resolved.length === 1 &&
    sports.includes(resolved[0])
    ? resolved[0]
    : null;
}

export async function acquireRecentTriviaCandidates(
  sports: readonly AITriviaSport[]
): Promise<RecentTriviaCandidate[]> {
  try {
    const news = await getCachedNews();
    const now = Date.now();

    const candidates: RecentTriviaCandidate[] = [];
    const seen = new Set<string>();

    for (const story of news.stories) {
      if (!story.publishedAt) continue;

      const published = Date.parse(story.publishedAt);
      const age = now - published;

      if (
        !Number.isFinite(published) ||
        age < 0 ||
        age > MAX_ARTICLE_AGE_MS
      ) {
        continue;
      }

      const sport =
        classifyArticlePath(story.link) ??
        classifyRecentTriviaSport(
          story.title,
          story.category,
          story.summary,
          sports
        );

      if (!sport || !sports.includes(sport)) continue;

      const url = validateTriviaSourceUrl(
        story.link,
        sport
      );

      if (!url) continue;

      const canonical = url.toString();

      if (seen.has(canonical)) continue;

      seen.add(canonical);

      // Exclude obvious previews and speculative headlines.
      if (PREVIEW_PATTERN.test(story.title)) continue;

      const headlineResult =
        RESULT_PATTERN.test(story.title);

      const summaryResult =
        RESULT_PATTERN.test(story.summary);

      // Recent-match evidence must contain a result signal.
      if (!headlineResult && !summaryResult) continue;

      const priority =
        (age <= DAY_MS
          ? 600
          : age <= 2 * DAY_MS
            ? 300
            : 0) +
        (headlineResult ? 200 : 100);

      candidates.push({
        sport,
        url: canonical,
        publishedAt: story.publishedAt,
        priority,
      });
    }

    candidates.sort(
      (a, b) =>
        b.priority - a.priority ||
        Date.parse(b.publishedAt) -
          Date.parse(a.publishedAt)
    );

    // Prefer diversity before selecting more
    // articles from the same sport.
    const selected: RecentTriviaCandidate[] = [];
    const selectedUrls = new Set<string>();
    const represented = new Set<AITriviaSport>();

    for (const candidate of candidates) {
      if (represented.has(candidate.sport)) continue;

      selected.push(candidate);
      selectedUrls.add(candidate.url);
      represented.add(candidate.sport);

      if (selected.length >= MAX_CANDIDATES) break;
    }

    for (const candidate of candidates) {
      if (selected.length >= MAX_CANDIDATES) break;
      if (selectedUrls.has(candidate.url)) continue;

      selected.push(candidate);
      selectedUrls.add(candidate.url);
    }

    console.info(
      "[AI Trivia] Recent evidence candidates",
      {
        eligibleArticles: candidates.length,
        selectedArticles: selected.length,
        sports: [...represented],
      }
    );

    return selected;

  } catch {
    console.warn(
      "[AI Trivia] Recent news unavailable; using existing evidence."
    );

    return [];
  }
}
