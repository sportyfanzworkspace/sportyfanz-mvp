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

export async function retrieveTriviaEvidence(
  sourceUrl: string,
  sport: AITriviaSport
): Promise<TriviaEvidence | null> {
  const url = validateTriviaSourceUrl(
    sourceUrl,
    sport
  );

  if (!url) return null;

  try {
    const response = await fetch(url, {
      method: "GET",

      headers: {
        Accept: "text/html,application/xhtml+xml",
        "User-Agent":
          "SportyFanzTriviaVerifier/1.0",
      },

      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(12000),
    });

    if (!response.ok) {
      await response.body?.cancel();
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
      return null;
    }

    return {
      url: url.toString(),
      title,
      text: bestText.slice(
        0,
        MAX_EVIDENCE_CHARS
      ),
      retrievedAt: new Date().toISOString(),
    };
  } catch {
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

    if (evidence) {
      accepted.push(evidence);
    }

    if (accepted.length >= MAX_SOURCES) {
      break;
    }
  }

  return accepted;
}
