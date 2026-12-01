import type { AITriviaSport } from "./types";

const GENERAL_SOURCES = [
  "olympics.com",
  "bbc.com",
  "bbc.co.uk",
  "skysports.com",
] as const;

const SPORT_SOURCES: Record<
  AITriviaSport,
  readonly string[]
> = {
  Football: [
    "fifa.com",
    "uefa.com",
    "theifab.com",
    "cafonline.com",
    "premierleague.com",
    "laliga.com",
    "bundesliga.com",
    "legaseriea.it",
  ],

  Basketball: [
    "nba.com",
    "fiba.basketball",
    "fiba.com",
    "wnba.com",
  ],

  Cricket: [
    "icc-cricket.com",
    "lords.org",
    "espncricinfo.com",
  ],

  Tennis: [
    "atptour.com",
    "wtatennis.com",
    "itftennis.com",
    "wimbledon.com",
    "usopen.org",
    "rolandgarros.com",
    "ausopen.com",
  ],

  Rugby: ["world.rugby"],
  Volleyball: ["fivb.com", "volleyballworld.com"],
  Baseball: ["mlb.com", "wbsc.org"],
  Boxing: ["worldboxing.org", "wbcboxing.com"],
  Athletics: ["worldathletics.org"],
  Swimming: ["worldaquatics.com"],
  Hockey: ["fih.hockey", "nhl.com"],
  "Table Tennis": ["ittf.com"],
  Badminton: ["bwfbadminton.com"],
  Golf: ["pgatour.com", "randa.org", "usga.org"],
  Handball: ["ihf.info"],
  Motorsport: ["fia.com", "formula1.com"],
  "American Football": ["nfl.com"],
};

export function getTrustedTriviaDomains(
  sport: AITriviaSport
): string[] {
  return [
    ...new Set([
      ...GENERAL_SOURCES,
      ...(SPORT_SOURCES[sport] ?? []),
    ]),
  ];
}

export function validateTriviaSourceUrl(
  value: string,
  sport: AITriviaSport
): URL | null {
  try {
    if (
      typeof value !== "string" ||
      value.length > 2000
    ) {
      return null;
    }

    const url = new URL(value);

    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port
    ) {
      return null;
    }

    const hostname =
      url.hostname.toLowerCase();

    const allowed =
      getTrustedTriviaDomains(sport).some(
        (domain) =>
          hostname === domain ||
          hostname === `www.${domain}`
      );

    if (!allowed) return null;

    // Remove recognised tracking parameters only.
    // Unknown query parameters remain prohibited.
    for (const key of [...url.searchParams.keys()]) {
      if (
        /^utm_(source|medium|campaign|term|content|id)$/i.test(key) ||
        key === "at_medium" ||
        key === "at_campaign" ||
        key === "at_link_id" ||
        key === "at_link_type" ||
        key === "at_format" ||
        key === "at_bbc_team" ||
        key === "at_ptr_name" ||
        key === "at_campaign_type" ||
        key === "at_link_origin" ||
        key === "at_creation"
      ) {
        url.searchParams.delete(key);
      }
    }

    if (url.search) return null;

    url.hash = "";

    return url;
  } catch {
    return null;
  }
}
