import "server-only";

import * as cheerio from "cheerio";

import {
  validateTriviaSourceUrl,
} from "./trusted-sources";

import type {
  AITriviaSport,
} from "./types";

export type TriviaEvidence = {
  url: string;
  title: string;
  text: string;
  retrievedAt: string;
};

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_EVIDENCE_CHARS = 12000;
const MAX_SOURCES = 3;

async function readBoundedHtml(
  response: Response
): Promise<string> {
  const reader = response.body?.getReader();

  if (!reader) {
    throw new Error("EMPTY_SOURCE_RESPONSE");
  }

  const decoder = new TextDecoder();

  let bytes = 0;
  let html = "";

  try {
    while (true) {
      const { done, value } =
        await reader.read();

      if (done) break;

      bytes += value.byteLength;

      if (bytes > MAX_RESPONSE_BYTES) {
        await reader.cancel();

        throw new Error(
          "SOURCE_RESPONSE_TOO_LARGE"
        );
      }

      html += decoder.decode(value, {
        stream: true,
      });
    }

    return html + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

function cleanText(value: string): string {
  return value
    .replace(/\s+/g, " ")
    .trim();
}

const MAX_SOURCE_REDIRECTS = 3;

async function fetchTrustedTriviaSource(
  initialUrl: URL,
  sport: AITriviaSport
): Promise<{ response: Response; url: URL }> {
  let currentUrl = initialUrl;

  const visited = new Set<string>();

  // One shared deadline across the entire redirect chain.
  const signal = AbortSignal.timeout(12000);

  for (
    let hop = 0;
    hop <= MAX_SOURCE_REDIRECTS;
    hop++
  ) {
    const validated = validateTriviaSourceUrl(
      currentUrl.toString(),
      sport
    );

    if (!validated) {
      throw new Error("UNTRUSTED_REDIRECT");
    }

    const key = validated.toString();

    if (visited.has(key)) {
      throw new Error("SOURCE_REDIRECT_LOOP");
    }

    visited.add(key);

    const response = await fetch(validated, {
      method: "GET",
      headers: {
        Accept: "text/html,application/xhtml+xml",
        "User-Agent": "SportyFanzTriviaVerifier/1.0",
      },
      redirect: "manual",
      cache: "no-store",
      signal,
    });

    if (
      ![301, 302, 303, 307, 308].includes(
        response.status
      )
    ) {
      return {
        response,
        url: validated,
      };
    }

    const location = response.headers.get(
      "location"
    );

    await response.body?.cancel();

    if (
      !location ||
      hop === MAX_SOURCE_REDIRECTS
    ) {
      throw new Error("SOURCE_REDIRECT_LIMIT");
    }

    const destination = new URL(
      location,
      validated
    );

    const next = validateTriviaSourceUrl(
      destination.toString(),
      sport
    );

    if (!next) {
      throw new Error("UNTRUSTED_REDIRECT");
    }

    currentUrl = next;
  }

  throw new Error("SOURCE_REDIRECT_LIMIT");
}

export async function retrieveTriviaEvidence(
  sourceUrl: string,
  sport: AITriviaSport
): Promise<TriviaEvidence | null> {
  const url = validateTriviaSourceUrl(
    sourceUrl,
    sport
  );

  if (!url) {
    console.warn("[AI Trivia] Evidence rejected", {
      sport,
      reason: "UNTRUSTED_SOURCE_URL",
    });

    return null;
  }

  try {
    const {
      response,
      url: resolvedUrl,
    } = await fetchTrustedTriviaSource(
      url,
      sport
    );

    if (!response.ok) {
      await response.body?.cancel();

      console.warn("[AI Trivia] Evidence unavailable", {
        sport,
        hostname: url.hostname,
        status: response.status,
      });

      return null;
    }

    const contentType =
      response.headers.get("content-type") ?? "";

    if (
      !contentType.includes("text/html") &&
      !contentType.includes(
        "application/xhtml+xml"
      )
    ) {
      await response.body?.cancel();

      console.warn("[AI Trivia] Evidence rejected", {
        sport,
        hostname: url.hostname,
        reason: "UNSUPPORTED_CONTENT_TYPE",
      });

      return null;
    }

    const html = await readBoundedHtml(
      response
    );

    const $ = cheerio.load(html);

    const title = cleanText(
      $("title").first().text()
    ).slice(0, 300);

    $(
      "script, style, noscript, iframe, " +
      "nav, footer, header, aside, form, " +
      "[hidden], [aria-hidden='true']"
    ).remove();

    // Preserve boundaries between adjacent HTML blocks.
    // Cheerio's plain text extraction otherwise joins them.
    $(
      "p, h1, h2, h3, h4, h5, h6, " +
      "li, td, th, div, section, br"
    ).each((_, element) => {
      $(element).prepend(" ");
      $(element).append(" ");
    });

    const selectors = [
      "article",
      "[itemprop='articleBody']",
      "main",
      "[role='main']",
    ];

    let bestText = "";

    for (const selector of selectors) {
      $(selector).each((_, element) => {
        const candidate = cleanText(
          $(element).text()
        );

        if (
          candidate.length >
          bestText.length
        ) {
          bestText = candidate;
        }
      });
    }

    if (bestText.length < 300) {
      console.warn("[AI Trivia] Evidence rejected", {
        sport,
        hostname: url.hostname,
        reason: "INSUFFICIENT_ARTICLE_TEXT",
        extractedCharacters: bestText.length,
      });

      return null;
    }

    return {
      url: resolvedUrl.toString(),
      title,
      text: bestText.slice(
        0,
        MAX_EVIDENCE_CHARS
      ),
      retrievedAt: new Date().toISOString(),
    };
  } catch (error) {
    console.warn("[AI Trivia] Evidence retrieval failed", {
      sport,
      hostname: url.hostname,
      reason:
        error instanceof Error &&
        error.name === "TimeoutError"
          ? "SOURCE_TIMEOUT"
          : error instanceof Error &&
            [
              "UNTRUSTED_REDIRECT",
              "SOURCE_REDIRECT_LOOP",
              "SOURCE_REDIRECT_LIMIT",
              "SOURCE_RESPONSE_TOO_LARGE",
            ].includes(error.message)
            ? error.message
            : "SOURCE_RETRIEVAL_ERROR",
    });

    return null;
  }
}

export async function collectTriviaEvidence(
  urls: string[],
  sport: AITriviaSport
): Promise<TriviaEvidence[]> {
  const accepted: TriviaEvidence[] = [];

  const candidates = [
    ...new Set(urls),
  ].slice(0, 5);

  for (const url of candidates) {
    const evidence =
      await retrieveTriviaEvidence(
        url,
        sport
      );

    if (
      evidence &&
      !accepted.some(
        item => item.url === evidence.url
      )
    ) {
      accepted.push(evidence);
    }

    if (accepted.length >= MAX_SOURCES) {
      break;
    }
  }

  return accepted;
}
