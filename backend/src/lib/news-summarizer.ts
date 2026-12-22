import * as cheerio from "cheerio";

type SummaryResult = {
  seoHeadline: string;
  feedSummary: string;
  articleSummary: string;
};

const ALLOWED_HOSTS = [
  "bbc.co.uk",
  "bbc.com",
  "bbci.co.uk",
  "skysports.com",
];

 
function cleanText(value: string): string {
  return value
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(
       /<a\b[^>]*>[\s\S]*?<\/a>/gi,
      (match) =>
      /read the complete article/i.test(match)
      ? " "
      : match.replace(/<[^>]*>/g, "")
     )
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|section|h[1-6]|li|blockquote)\s*>/gi, "\n\n")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/\[.*?Read the complete article.*?\]\([^)]*\)/gi, " ")
    .replace(/Read the complete article\s*:?\s*https?:\/\/\S+/gi, " ")
    .replace(/Read the complete article/gi, " ")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function limitWords(text: string, maxWords: number): string {
  const cleaned = cleanText(text);
  const words = cleaned.split(/\s+/).filter(Boolean);

  if (words.length <= maxWords) return cleaned;

  let remaining = maxWords;
  const paragraphs = cleaned
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);

  const result: string[] = [];

  for (const paragraph of paragraphs) {
    if (remaining <= 0) break;

    const kept = paragraph
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, remaining);

    if (kept.length) {
      result.push(kept.join(" "));
      remaining -= kept.length;
    }
  }

  if (result.length) {
    result[result.length - 1] =
      result[result.length - 1].replace(/[.,;:!?]+$/, "") + ".";
  }

  return result.join("\n\n");
}

function fallbackSummary(
  title: string,
  sourceText: string,
  maxWords: number
): string {
  const text = cleanText(sourceText);

  if (!text || text.toLowerCase() === title.trim().toLowerCase()) {
    return "";
  }

  return limitWords(text, maxWords);
}

function isAllowedArticleUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();

    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      ALLOWED_HOSTS.some(
        (domain) => host === domain || host.endsWith(`.${domain}`)
      )
    );
  } catch {
    return false;
  }
}

export async function extractArticleText(url: string): Promise<string> {
  if (!isAllowedArticleUrl(url)) {
    throw new Error("Unsupported article URL");
  }

  const response = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (compatible; SportyFanzNews/1.0)",
      Accept: "text/html,application/xhtml+xml",
    },
    signal: AbortSignal.timeout(12000),
    cache: "no-store",
    redirect: "error",
  });

  if (!response.ok) {
    throw new Error(`Publisher returned HTTP ${response.status}`);
  }

  const contentType = response.headers.get("content-type") || "";
  if (!contentType.toLowerCase().includes("text/html")) {
    throw new Error("Publisher did not return HTML");
  }

  const html = await response.text();
  if (html.length > 3_000_000) {
    throw new Error("Publisher page is too large");
  }

  const $ = cheerio.load(html);

  $("script, style, noscript, iframe, nav, footer, header, aside").remove();
  $("[aria-label*='advert'], [class*='advert'], [class*='promo']").remove();

  const selectors = [
    "article",
    "[itemprop='articleBody']",
    "[data-component='article-body']",
    ".article__body",
    ".article-body",
    ".story-body",
    "main",
  ];

  let bestText = "";

  
for (const selector of selectors) {
  const candidates = $(selector)
    .map((_, element) => {
      const article = $(element).clone();

      article.find(
        "script, style, nav, footer, aside, figure, " +
        ".caption, .byline, [class*='advert'], [class*='promo']"
      ).remove();

      const paragraphs = article
        .find("p")
        .map((_, paragraph) => cleanText($(paragraph).text()))
        .get()
        .filter(Boolean);

      // Preserve paragraph boundaries instead of flattening the article.
      const paragraphText = paragraphs.join("\n\n");

      // Fall back to the container text if it has no paragraph elements.
      return paragraphText || cleanText(article.text());
    })
    .get()
    .sort((a, b) => b.length - a.length);

  if (candidates[0] && candidates[0].length > bestText.length) {
    bestText = candidates[0];
  }

  if (bestText.length >= 1200) break;
}


  const wordCount = bestText.split(/\s+/).filter(Boolean).length;

  if (bestText.length < 1200 || wordCount < 180) {
    throw new Error(
      `Insufficient article content: ${wordCount} words extracted`
    );
  }

  return bestText.slice(0, 18000);
}

const STOP_WORDS = new Set(
  `a an and are as at be been being but by for from had has have he her hers
  him his i if in into is it its itself me more most my no nor not of on or
  our ours she so some such than that the their theirs them then there these
  they this those to too was we were what when where which who will with you
  your yours after also back before between both can could did do does down
  during each few further here how just now only other out over own same should
  through under until up very while why about against all any because below
  above again once during further`.split(/\s+/)
);

type RankedSentence = {
  text: string;
  index: number;
  paragraph: number;
  words: string[];
  score: number;
};

function tokenize(value: string): string[] {
  return value
    .toLowerCase()
    .match(/[a-z0-9]+(?:['’-][a-z0-9]+)*/g) || [];
}

function sentenceSimilarity(a: string[], b: string[]): number {
  const left = new Set(a.filter((word) => !STOP_WORDS.has(word)));
  const right = new Set(b.filter((word) => !STOP_WORDS.has(word)));

  if (!left.size || !right.size) return 0;

  let overlap = 0;
  for (const word of left) {
    if (right.has(word)) overlap++;
  }

  return overlap / (Math.log(left.size + 1) + Math.log(right.size + 1));
}

export function buildLocalArticleSummary(
  title: string,
  articleText: string
): string {
  const paragraphs = articleText
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);

  const sentences: RankedSentence[] = [];
  let sentenceIndex = 0;

  for (let paragraphIndex = 0; paragraphIndex < paragraphs.length; paragraphIndex++) {
    const parts = paragraphs[paragraphIndex]
      .replace(/\s+/g, " ")
      .split(/(?<=[.!?])\s+(?=[A-Z0-9“"'(])/)
      .map((sentence) => sentence.trim())
      .filter((sentence) => sentence.split(/\s+/).length >= 7);

    for (const sentence of parts) {
      const words = tokenize(sentence).filter(
        (word) => !STOP_WORDS.has(word) && word.length > 2
      );

      if (words.length < 4) continue;

      sentences.push({
        text: sentence,
        index: sentenceIndex++,
        paragraph: paragraphIndex,
        words,
        score: 0,
      });
    }
  }

  if (sentences.length < 4) return "";

  const documentFrequency = new Map<string, number>();
  for (const sentence of sentences) {
    for (const word of new Set(sentence.words)) {
      documentFrequency.set(word, (documentFrequency.get(word) || 0) + 1);
    }
  }

  const titleWords = new Set(
    tokenize(title).filter(
      (word) => !STOP_WORDS.has(word) && word.length > 2
    )
  );

  const sentenceCount = sentences.length;

  for (const sentence of sentences) {
    const termScore = sentence.words.reduce((total, word) => {
      const frequency = documentFrequency.get(word) || 1;
      const inverseFrequency = Math.log(
        1 + sentenceCount / frequency
      );
      return total + inverseFrequency;
    }, 0) / Math.sqrt(sentence.words.length);

    const titleMatches = sentence.words.filter(
      (word) => titleWords.has(word)
    ).length;

    const titleScore = titleWords.size
      ? titleMatches / titleWords.size
      : 0;

    const positionScore = 1 / (1 + sentence.index * 0.035);

    sentence.score =
      termScore * 0.65 +
      titleScore * 2.5 +
      positionScore * 0.8;
  }

  // TextRank-style refinement: sentences gain relevance from
  // their lexical relationship with other sentences.
  let scores = sentences.map((sentence) => sentence.score);

  for (let iteration = 0; iteration < 5; iteration++) {
    scores = sentences.map((sentence, index) => {
      let relatedScore = 0;
      let totalSimilarity = 0;

      for (let otherIndex = 0; otherIndex < sentences.length; otherIndex++) {
        if (otherIndex === index) continue;

        const similarity = sentenceSimilarity(
          sentence.words,
          sentences[otherIndex].words
        );

        if (similarity > 0) {
          relatedScore += similarity * scores[otherIndex];
          totalSimilarity += similarity;
        }
      }

      return sentence.score +
        (totalSimilarity ? 0.15 * relatedScore / totalSimilarity : 0);
    });
  }

  sentences.forEach((sentence, index) => {
    sentence.score = scores[index];
  });

  // Select relevant sentences while avoiding near-duplicates.
  const ranked = [...sentences].sort((a, b) => b.score - a.score);
  const selected: RankedSentence[] = [];
  let selectedWordCount = 0;
  const maxWords = Math.min(
    400,
    Math.max(120, Math.floor(articleText.split(/\s+/).length * 0.55))
  );

  for (const candidate of ranked) {
    const candidateWords = candidate.text.split(/\s+/).length;

    if (selectedWordCount + candidateWords > maxWords) continue;

    const duplicate = selected.some(
      (existing) =>
        sentenceSimilarity(candidate.words, existing.words) > 0.72
    );

    if (duplicate) continue;

    selected.push(candidate);
    selectedWordCount += candidateWords;

    if (selectedWordCount >= maxWords * 0.85) break;
  }

  if (selectedWordCount < 80) return "";

  // Restore the publisher's original sentence order.
  selected.sort((a, b) => a.index - b.index);

  const result: string[] = [];
  let currentParagraph = "";
  let previousParagraph = -1;

  for (const sentence of selected) {
    if (
      currentParagraph &&
      sentence.paragraph !== previousParagraph
    ) {
      result.push(currentParagraph.trim());
      currentParagraph = "";
    }

    currentParagraph += `${sentence.text} `;
    previousParagraph = sentence.paragraph;
  }

  if (currentParagraph.trim()) {
    result.push(currentParagraph.trim());
  }

  return result.join("\n\n");
}

export async function summarizeSportsStory(
  title: string,
  sourceText: string,
  _source: string,
  articleUrl?: string
): Promise<SummaryResult> {
  const fallbackFeed = fallbackSummary(title, sourceText, 45);

  if (!articleUrl || !isAllowedArticleUrl(articleUrl)) {
    return {
      seoHeadline: cleanText(title),
      feedSummary: fallbackFeed,
      articleSummary: "",
    };
  }

  try {
    const articleText = await extractArticleText(articleUrl);
    const articleSummary = buildLocalArticleSummary(title, articleText);

    return {
      seoHeadline: cleanText(title),
      feedSummary: fallbackFeed,
      articleSummary,
    };
  } catch (error) {
    console.warn(
      "SportyFanz local article summarisation unavailable:",
      error instanceof Error ? error.message : error
    );

    return {
      seoHeadline: cleanText(title),
      feedSummary: fallbackFeed,
      articleSummary: "",
    };
  }
}
