import type { RuntimeConfig } from "./types";

export const DEFAULT_TOPIC = "latest developments in local-first software";

export function requireEnv(name: string): string {
  const value = process.env[name];

  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
}

export function createFilename(topic: string): string {
  const slug = topic.replace(/[^a-z0-9]+/gi, "-").toLowerCase().slice(0, 50);
  return `research-${slug || "brief"}.md`;
}

function envInt(
  name: string,
  fallback: number,
  bounds: { min?: number; max?: number } = {}
): number {
  const raw = process.env[name];

  if (!raw) {
    return fallback;
  }

  const parsed = Number.parseInt(raw, 10);

  if (Number.isNaN(parsed)) {
    return fallback;
  }

  let value = parsed;
  if (bounds.min !== undefined) {
    value = Math.max(bounds.min, value);
  }
  if (bounds.max !== undefined) {
    value = Math.min(bounds.max, value);
  }

  return value;
}

function envBoolean(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (!raw) {
    return fallback;
  }

  return ["1", "true", "yes", "on"].includes(raw.toLowerCase());
}

function parseListEnv(name: string): string[] {
  const raw = process.env[name];
  if (!raw) {
    return [];
  }

  return raw
    .split("|")
    .map((value) => value.trim())
    .filter(Boolean);
}

export function buildConfig(): RuntimeConfig {
  return {
    searchResultsPerQuery: envInt("SEARCH_RESULTS_PER_QUERY", 15, {
      min: 1,
      max: 25,
    }),
    maxSearchQueries: envInt("MAX_SEARCH_QUERIES", 5, {
      min: 1,
      max: 8,
    }),
    maxCandidatesForFetch: envInt("MAX_FETCH_CANDIDATES", 30, {
      min: 5,
      max: 100,
    }),
    maxPerDomain: envInt("MAX_RESULTS_PER_DOMAIN", 2, {
      min: 1,
      max: 10,
    }),
    fetchConcurrency: envInt("FETCH_CONCURRENCY", 5, {
      min: 1,
      max: 20,
    }),
    maxFetchAttempts: envInt("MAX_FETCH_ATTEMPTS", 3, {
      min: 1,
      max: 8,
    }),
    searchRetryAttempts: envInt("SEARCH_RETRY_ATTEMPTS", 3, {
      min: 1,
      max: 8,
    }),
    retryBaseDelayMs: envInt("RETRY_BASE_DELAY_MS", 500, {
      min: 100,
      max: 5_000,
    }),
    minContentChars: envInt("MIN_CONTENT_CHARS", 200, {
      min: 50,
      max: 2_000,
    }),
    maxCharsPerPage: envInt("MAX_CHARS_PER_PAGE", 5_000, {
      min: 500,
      max: 20_000,
    }),
    maxSourcesForSummary: envInt("MAX_SOURCES_FOR_SUMMARY", 18, {
      min: 3,
      max: 40,
    }),
    summaryChunkSize: envInt("SUMMARY_CHUNK_SIZE", 6, {
      min: 2,
      max: 12,
    }),
    openaiModel: process.env.OPENAI_MODEL ?? "gpt-4o",
    proxyRetryEnabled: envBoolean("FETCH_PROXY_RETRY", true),
    proxyRetryAttempt: envInt("FETCH_PROXY_RETRY_ATTEMPT", 2, {
      min: 1,
      max: 8,
    }),
    extraSearchQueries: parseListEnv("EXTRA_SEARCH_QUERIES"),
  };
}
