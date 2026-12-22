import Parser from "rss-parser";
import { unstable_cache } from "next/cache";
import { classifyNews } from "./news/news-classifier";
import { rankNews } from "./news/news-ranking";
import { deduplicateNews } from "./news/news-deduplication";
import { distributeNews } from "./news/news-distribution";
import { summarizeSportsStory } from "./news-summarizer";


const parser = new Parser({
  timeout: 10000,
  headers: {
    "User-Agent": "SportyFanzNews/1.0",
  },
  customFields: {
    item: [
      "media:content",
      "media:thumbnail",
      "enclosure",
      "content:encoded",
    ],
  },
});

const FEEDS: {
  name: string;
  url: string;
  sportsOnly?: boolean;
}[] = [
  {
    name: "BBC Sport",
    url: "https://feeds.bbci.co.uk/sport/rss.xml",
  },
  {
    name: "Sky Sports",
    url: "https://www.skysports.com/rss/12040",
  },
  {
    name: "BBC Africa",
    url: "https://feeds.bbci.co.uk/news/world/africa/rss.xml",
    sportsOnly: true,
  },
];

const getCachedStorySummary = unstable_cache(
  async (
    title: string,
    sourceText: string,
    source: string,
    articleUrl: string
  ) => summarizeSportsStory(
    title,
    sourceText,
    source,
    articleUrl
  ),
  ["sportyfanz-news-summary-v1"],
  {
    revalidate: 86400,
    tags: ["sportyfanz-news-summaries"],
  }
);

export type HomeNewsStory = {
  id: string;
  title: string;
  seoHeadline: string;
  summary: string;
  feedSummary: string;
  articleSummary: string;
  category: string;
  sport?: string;
  topic?: string;
  geography?: string;
  regions?: string[];
  source: string;
  publishedAt: string | null;
  link: string;
  image: string | null;
};

type NewsStory = HomeNewsStory;

type FeedItem = Parser.Item & {
  "content:encoded"?: string;
  "media:content"?: unknown;
  "media:thumbnail"?: unknown;
  enclosure?: {
    url?: string;
    type?: string;
  };
};

function decodeFeedText(value: string): string {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p\s*>/gi, "\n\n")
    .replace(/<\/div\s*>/gi, "\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&#(\d+);/g, (_, number: string) => {
      const code = Number(number);

      return code <= 0x10ffff &&
        !(code >= 0xd800 && code <= 0xdfff)
        ? String.fromCodePoint(code)
        : " ";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, number: string) => {
      const code = parseInt(number, 16);

      return code <= 0x10ffff &&
        !(code >= 0xd800 && code <= 0xdfff)
        ? String.fromCodePoint(code)
        : " ";
    })
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

function extractSummary(item: FeedItem): string {
  const candidates = [
    item["content:encoded"],
    item.content,
    item.contentSnippet,
    item.summary,
  ];

  const cleaned = candidates
    .filter((value): value is string => typeof value === "string")
    .map(decodeFeedText)
    .filter(Boolean);

  // Use the longest text supplied by the feed.
  return cleaned.sort((a, b) => b.length - a.length)[0]?.slice(0, 5000) ?? "";
}

function getImage(item: FeedItem): string | null {
  const enclosure = item.enclosure;

  if (enclosure?.url && enclosure.type?.startsWith("image/")) {
    return enclosure.url;
  }

  const raw = item as Record<string, unknown>;

  const mediaContent = raw["media:content"] as
    | { $?: { url?: string } }
    | { $?: { url?: string } }[]
    | undefined;

  const media = Array.isArray(mediaContent)
    ? mediaContent[0]
    : mediaContent;

  if (media?.$?.url) {
    return media.$.url;
  }

  const thumbnail = raw["media:thumbnail"] as
    | { $?: { url?: string } }
    | undefined;

  return thumbnail?.$?.url ?? null;
}

function getCategory(title: string, categories?: string[]): string {
  const text = title.toLowerCase();

  if (/rugby/.test(text)) return "Rugby";
  if (/cricket/.test(text)) return "Cricket";

  if (/formula.?1|f1|grand prix|motorsport/.test(text)) {
    return "Formula 1";
  }

  if (/tennis|wimbledon|atp|wta/.test(text)) {
    return "Tennis";
  }

  if (/basketball|nba/.test(text)) {
    return "Basketball";
  }

  if (/transfer|signing|contract/.test(text)) {
    return "Transfers";
  }

  if (/football|premier league|champions league|soccer/.test(text)) {
    return "Football";
  }

  const supplied = categories?.[0]?.trim();

  if (
    supplied &&
    !/^(sports|news story|article\/blog|liveblog)$/i.test(supplied)
  ) {
    return supplied;
  }

  return "Sports";
}

function isSportsRelevant(title: string, summary: string): boolean {
  const text = `${title} ${summary}`.toLowerCase();
  const sportsPattern = /\b(?:sport|sports|football|soccer|rugby|cricket|basketball|tennis|athletics|athlete|marathon|boxing|mma|wrestling|motorsport|formula.?1|grand prix|golf|swimming|hockey|volleyball|badminton|baseball|cycling|gymnastics|olympic|paralympic|afcon|wafcon|caf champions league|caf confederation cup|fifa|uefa|world cup|premier league|champions league|league title|cup final|semi-final|quarter-final|match report|matchday|kick-off|kickoff|goalkeeper|striker|midfielder|defender|transfer|signed|signing|coach|manager|suspension|sent off|red card|penalty shootout|springboks|bafana bafana|banyana banyana|super eagles|super falcons|black stars|atlas lions|teranga lions|ivory coast national team|basketball africa league)\b/i;

  return sportsPattern.test(text);
}

function canonicalUrl(value: string): string {
  try {
    const url = new URL(value);

    url.hash = "";

    // Remove tracking parameters so duplicate feed entries can be merged.
    for (const key of [...url.searchParams.keys()]) {
      if (
        key.startsWith("utm_") ||
        ["at_medium", "at_campaign", "ocid"].includes(key)
      ) {
        url.searchParams.delete(key);
      }
    }

    return url.toString().replace(/\/$/, "");
  } catch {
    return value.split("?")[0].replace(/\/$/, "");
  }
}

async function fetchFeed(
  feed: (typeof FEEDS)[number]
): Promise<NewsStory[]> {
  try {
    const response = await fetch(feed.url, {
      headers: {
        "User-Agent": "SportyFanzNews/1.0",
      },
      signal: AbortSignal.timeout(10000),
      next: {
        revalidate: 600,
      },
    });

    if (!response.ok) {
      throw new Error(`Feed returned HTTP ${response.status}`);
    }

    const xml = await response.text();
    const parsed = await parser.parseString(xml);

    const stories: NewsStory[] = parsed.items.flatMap((rawItem) => {
      const item = rawItem as FeedItem;
      const title = (item.title || "Sports news").trim();
      const link = (item.link || "").trim();

      if (!link) {
        return [];
      }

      const rawDate = item.isoDate || item.pubDate;
      const date = rawDate ? new Date(rawDate) : null;

      const publishedAt =
        date && !Number.isNaN(date.getTime())
          ? date.toISOString()
          : null;

      const summary = extractSummary(item);

      // BBC Africa is a general-news feed, so retain sports stories only.
      if (feed.sportsOnly && !isSportsRelevant(title, summary)) {
        return [];
      }

      const feedSummary = summary
        .split(/\s+/)
        .slice(0, 45)
        .join(" ");

      return [{
        id: `${feed.name}-${canonicalUrl(link) || title}`,
        title,
        seoHeadline: title,
        summary,
        feedSummary,
        articleSummary: "",
        category: getCategory(title, item.categories),
        source: feed.name,
        publishedAt,
        link,
        image: getImage(item),
      }];
    });

    return stories;
  } catch (error) {
    console.error(`SportyFanz news feed error (${feed.name}):`, error);
    return [];
  }
}

export type CachedNewsResult = {
  stories: HomeNewsStory[];
  priorityStories: HomeNewsStory[];
  updatedAt: string;
};

export const getCachedNews = unstable_cache(
  async (): Promise<CachedNewsResult> => {
    const results = await Promise.all(FEEDS.map(fetchFeed));

    // Classify all collected RSS stories.
    const classifiedStories = results
      .flat()
      .map((story) => ({
        ...story,
        ...classifyNews({
          title: story.title,
          description: story.summary || story.feedSummary,
          category: story.category,
          articleUrl: story.link,
        }),
      }));

    // Rank first so deduplication retains the preferred version.
    const rankedStories = rankNews(classifiedStories);

    // Remove duplicate articles and distribute editorial coverage.
    const uniqueStories = deduplicateNews(rankedStories);

   // Homepage selection: highest editorial priority, without
   // the coverage-balancing adjustments used by the main News feed.
   const priorityStories = uniqueStories
    .filter((story) => story.image && story.link && story.title)
    .slice(0, 4);

   const selectedStories = distributeNews(uniqueStories, 60);

    // Enrich only the six highest-priority selected stories.
    // Each article summary is independently cached for 24 hours.
    const enrichedStories = await Promise.all(
      selectedStories.map(async (story, index) => {
        if (index >= 6) {
          return story;
        }

        try {
          const summary = await getCachedStorySummary(
            story.title,
            story.summary,
            story.source,
            story.link
          );

          return {
            ...story,
            seoHeadline:
              summary.seoHeadline || story.seoHeadline,
            feedSummary:
              summary.feedSummary || story.feedSummary,
            articleSummary:
              summary.articleSummary || story.articleSummary,
          };
        } catch (error) {
          console.error(
            "SportyFanz news enrichment error:",
            story.link,
            error
          );

          // Preserve the original RSS story if enrichment fails.
          return story;
        }
      })
    );

    // Preserve the existing category while exposing editorial classifications.
    const stories: HomeNewsStory[] = enrichedStories.map(
      ({ editorialScore, ...story }) => story
    );

    return {
      stories,
       priorityStories: priorityStories.map(
      ({ editorialScore, ...story }) => story
     ),
      updatedAt: new Date().toISOString(),
    };
  },
  ["sportyfanz-cached-news-feed-v5-rss-listing"],
  {
    revalidate: 600,
    tags: ["sportyfanz-news"],
  }
);

