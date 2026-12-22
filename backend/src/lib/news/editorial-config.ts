export const NEWS_EDITORIAL_CONFIG = {
  minimumDescriptionWords: 50,
  preferredDescriptionWords: 80,
  maximumDescriptionWords: 150,

  refreshSeconds: 600,
  breakingNewsHours: 3,
  trendingNewsHours: 24,
  latestNewsHours: 48,

  geographyTargets: {
    Nigeria: 30,
    Africa: 25,
    International: 45,
  },

  sportTargets: {
    Football: 60,
    Basketball: 10,
    Tennis: 8,
    "Formula 1": 7,
    "Combat Sports": 5,
    Cricket: 5,
    Other: 5,
  },

  rankingWeights: {
    freshness: 30,
    importance: 25,
    regionalRelevance: 20,
    footballPriority: 15,
    sourceQuality: 10,
  },
} as const;

export const NEWS_TOPICS = [
  "Breaking News",
  "Transfers",
  "New Signings",
  "Injuries",
  "Recovery Updates",
  "Managerial Changes",
  "Suspensions",
  "Match Previews",
  "Match Reports",
  "Squad Announcements",
  "Contract Updates",
  "Interviews",
  "Competition News",
  "Records and Achievements",
  "Awards",
  "Refereeing and VAR",
  "Retirements",
  "Club Management",
  "Sports Development",
  "Sponsorships",
  "Transfer Rumours",
  "General News",
] as const;

export type NewsTopic =
  (typeof NEWS_TOPICS)[number];

export type NewsGeography =
  keyof typeof NEWS_EDITORIAL_CONFIG.geographyTargets;

export const NEWS_TOPIC_PRIORITY:
  Record<NewsTopic, number> = {
    "Breaking News": 100,
    "Transfers": 100,
    "New Signings": 100,
    "Injuries": 100,
    "Recovery Updates": 95,
    "Managerial Changes": 90,
    "Suspensions": 85,
    "Match Previews": 80,
    "Match Reports": 85,
    "Squad Announcements": 85,
    "Contract Updates": 85,
    "Interviews": 75,
    "Competition News": 80,
    "Records and Achievements": 85,
    "Awards": 80,
    "Refereeing and VAR": 80,
    "Retirements": 65,
    "Club Management": 65,
    "Sports Development": 65,
    "Sponsorships": 55,
    "Transfer Rumours": 25,
    "General News": 50,
  };
