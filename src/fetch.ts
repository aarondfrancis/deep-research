import { Browserbase } from "@browserbasehq/sdk";
import * as cheerio from "cheerio";

import { backoffDelayMs, sleep } from "./async";
import {
  formatError,
  getErrorStatus,
  isRetriableError,
  shouldRetryStatus,
} from "./http";
import type {
  FetchOutcome,
  FetchedPage,
  RuntimeConfig,
  SearchCandidate,
} from "./types";

function selectDiversePagesInternal(
  pages: FetchedPage[],
  maxSources: number,
  maxPerDomain: number
): FetchedPage[] {
  const selected: FetchedPage[] = [];
  const overflow: FetchedPage[] = [];
  const domainCounts = new Map<string, number>();

  for (const page of pages) {
    const domainCount = domainCounts.get(page.domain) ?? 0;

    if (domainCount < maxPerDomain) {
      selected.push(page);
      domainCounts.set(page.domain, domainCount + 1);

      if (selected.length >= maxSources) {
        return selected;
      }
    } else {
      overflow.push(page);
    }
  }

  for (const page of overflow) {
    if (selected.length >= maxSources) {
      break;
    }
    selected.push(page);
  }

  return selected;
}

function normalizeWhitespace(text: string): string {
  return text
    .replace(/\r/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function extractTextFromHtml(html: string): string {
  const $ = cheerio.load(html);

  $(
    [
      "script",
      "style",
      "noscript",
      "nav",
      "footer",
      "header",
      "aside",
      "form",
      "button",
      "svg",
      "canvas",
      "iframe",
      "[role='navigation']",
      "[aria-hidden='true']",
    ].join(",")
  ).remove();

  const blockText = $("article p, main p, p, li, h1, h2, h3, blockquote")
    .map((_, el) => $(el).text().trim())
    .get()
    .filter(Boolean)
    .join("\n");

  const fallback = $("body").text();
  const chosen = blockText.length >= 300 ? blockText : fallback;

  return normalizeWhitespace(chosen);
}

function isSupportedContentType(contentType: string): boolean {
  if (!contentType) {
    return true;
  }

  const normalized = contentType.toLowerCase();
  return (
    normalized.includes("text/html") ||
    normalized.includes("application/xhtml+xml") ||
    normalized.includes("text/plain") ||
    normalized.includes("text/markdown") ||
    normalized.includes("application/xml") ||
    normalized.includes("text/xml") ||
    normalized.startsWith("text/")
  );
}

function extractText(content: string, contentType: string): string {
  const normalizedType = contentType.toLowerCase();

  if (
    normalizedType.includes("html") ||
    content.trimStart().startsWith("<!DOCTYPE html") ||
    content.includes("<html")
  ) {
    return extractTextFromHtml(content);
  }

  return normalizeWhitespace(content);
}

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) {
    return text;
  }

  const sliced = text.slice(0, maxChars);
  const breakpoints = [
    sliced.lastIndexOf(". "),
    sliced.lastIndexOf("! "),
    sliced.lastIndexOf("? "),
    sliced.lastIndexOf("\n"),
  ];
  const lastBreakpoint = Math.max(...breakpoints);

  if (lastBreakpoint > maxChars * 0.65) {
    return sliced.slice(0, lastBreakpoint + 1).trim();
  }

  return sliced.trim();
}

export async function fetchCandidateWithRetry(
  bb: Browserbase,
  candidate: SearchCandidate,
  config: RuntimeConfig
): Promise<FetchOutcome> {
  for (let attempt = 1; attempt <= config.maxFetchAttempts; attempt += 1) {
    const useProxy =
      config.proxyRetryEnabled && attempt >= config.proxyRetryAttempt;

    try {
      const response = await bb.fetchAPI.create({
        url: candidate.url,
        allowRedirects: true,
        proxies: useProxy,
      });

      if (response.statusCode < 200 || response.statusCode >= 300) {
        if (
          shouldRetryStatus(response.statusCode) &&
          attempt < config.maxFetchAttempts
        ) {
          await sleep(backoffDelayMs(attempt, config.retryBaseDelayMs));
          continue;
        }

        return {
          ok: false,
          candidate,
          attempts: attempt,
          reason: `HTTP ${response.statusCode}`,
          statusCode: response.statusCode,
          contentType: response.contentType,
        };
      }

      if (!isSupportedContentType(response.contentType)) {
        return {
          ok: false,
          candidate,
          attempts: attempt,
          reason: `unsupported content type: ${response.contentType || "unknown"}`,
          statusCode: response.statusCode,
          contentType: response.contentType,
        };
      }

      const extractedText = extractText(response.content, response.contentType);

      if (extractedText.length < config.minContentChars) {
        return {
          ok: false,
          candidate,
          attempts: attempt,
          reason: `too little content (${extractedText.length} chars)`,
          statusCode: response.statusCode,
          contentType: response.contentType,
        };
      }

      return {
        ok: true,
        candidate,
        attempts: attempt,
        usedProxy: useProxy,
        statusCode: response.statusCode,
        contentType: response.contentType,
        page: {
          title: candidate.title,
          url: candidate.url,
          canonicalUrl: candidate.canonicalUrl,
          domain: candidate.domain,
          query: candidate.query,
          extractedCharCount: extractedText.length,
          content: truncateText(extractedText, config.maxCharsPerPage),
        },
      };
    } catch (error) {
      const message = formatError(error);
      const status = getErrorStatus(error);

      if (!isRetriableError(error) || attempt >= config.maxFetchAttempts) {
        return {
          ok: false,
          candidate,
          attempts: attempt,
          reason: message,
          statusCode: status,
        };
      }

      await sleep(backoffDelayMs(attempt, config.retryBaseDelayMs));
    }
  }

  return {
    ok: false,
    candidate,
    attempts: config.maxFetchAttempts,
    reason: "fetch retries exhausted",
  };
}

export function selectDiversePages(
  pages: FetchedPage[],
  maxSources: number,
  maxPerDomain: number
): FetchedPage[] {
  return selectDiversePagesInternal(pages, maxSources, maxPerDomain);
}
