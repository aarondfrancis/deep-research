import { Browserbase } from "@browserbasehq/sdk";

import { backoffDelayMs, sleep } from "./async";
import { formatError, isRetriableError } from "./http";
import type {
  DiscoveryResult,
  RuntimeConfig,
  SearchCandidate,
} from "./types";

const TRACKING_PARAM_PREFIXES = ["utm_"];
const TRACKING_PARAMS = new Set([
  "fbclid",
  "gclid",
  "mc_cid",
  "mc_eid",
  "igshid",
  "mkt_tok",
]);

function uniquePreservingOrder(values: string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];

  for (const value of values) {
    const key = value.trim().toLowerCase();
    if (!key || seen.has(key)) {
      continue;
    }
    seen.add(key);
    unique.push(value.trim());
  }

  return unique;
}

function buildSearchQueries(topic: string, config: RuntimeConfig): string[] {
  const year = new Date().getFullYear();

  const templatedQueries = [
    topic,
    `${topic} latest developments`,
    `${topic} ${year} trends`,
    `${topic} benchmarks`,
    `${topic} case studies`,
    `${topic} expert analysis`,
    `${topic} adoption challenges`,
  ];

  return uniquePreservingOrder([...templatedQueries, ...config.extraSearchQueries]).slice(
    0,
    config.maxSearchQueries
  );
}

function canonicalizeUrl(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);

    if (url.protocol !== "https:" && url.protocol !== "http:") {
      return null;
    }

    url.hash = "";
    url.hostname = url.hostname.toLowerCase();

    const filteredParams: Array<[string, string]> = [];
    for (const [key, value] of url.searchParams.entries()) {
      const lowerKey = key.toLowerCase();
      const isTrackingPrefix = TRACKING_PARAM_PREFIXES.some((prefix) =>
        lowerKey.startsWith(prefix)
      );
      const isTrackingParam = TRACKING_PARAMS.has(lowerKey);

      if (!isTrackingPrefix && !isTrackingParam) {
        filteredParams.push([key, value]);
      }
    }

    filteredParams.sort((a, b) => a[0].localeCompare(b[0]));
    url.search = "";
    for (const [key, value] of filteredParams) {
      url.searchParams.append(key, value);
    }

    const trimmedPath = url.pathname.replace(/\/+$/g, "");
    url.pathname = trimmedPath || "/";

    return url.toString();
  } catch {
    return null;
  }
}

function extractDomain(urlString: string): string {
  try {
    const url = new URL(urlString);
    return url.hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "unknown-domain";
  }
}

function candidatePriority(candidate: SearchCandidate): number {
  return candidate.queryIndex * 1_000 + candidate.rank;
}

function dedupeCandidates(candidates: SearchCandidate[]): SearchCandidate[] {
  const byCanonicalUrl = new Map<string, SearchCandidate>();

  for (const candidate of candidates) {
    const existing = byCanonicalUrl.get(candidate.canonicalUrl);
    if (!existing || candidatePriority(candidate) < candidatePriority(existing)) {
      byCanonicalUrl.set(candidate.canonicalUrl, candidate);
    }
  }

  return Array.from(byCanonicalUrl.values()).sort(
    (a, b) => candidatePriority(a) - candidatePriority(b)
  );
}

function selectDiverseCandidates(
  candidates: SearchCandidate[],
  maxCandidates: number,
  maxPerDomain: number
): SearchCandidate[] {
  const selected: SearchCandidate[] = [];
  const overflow: SearchCandidate[] = [];
  const domainCounts = new Map<string, number>();

  for (const candidate of candidates) {
    const domainCount = domainCounts.get(candidate.domain) ?? 0;

    if (domainCount < maxPerDomain) {
      selected.push(candidate);
      domainCounts.set(candidate.domain, domainCount + 1);

      if (selected.length >= maxCandidates) {
        return selected;
      }
    } else {
      overflow.push(candidate);
    }
  }

  for (const candidate of overflow) {
    if (selected.length >= maxCandidates) {
      break;
    }
    selected.push(candidate);
  }

  return selected;
}

async function searchWithRetry(
  bb: Browserbase,
  query: string,
  numResults: number,
  maxAttempts: number,
  retryBaseDelayMs: number
) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await bb.search.web({
        query,
        numResults,
      });
    } catch (error) {
      if (!isRetriableError(error) || attempt >= maxAttempts) {
        throw error;
      }

      const delay = backoffDelayMs(attempt, retryBaseDelayMs);
      console.log(
        `  ↺ Search retry (${attempt}/${maxAttempts}) for "${query}" in ${delay}ms — ${formatError(error)}`
      );
      await sleep(delay);
    }
  }

  throw new Error(`Search failed for query: ${query}`);
}

export async function discoverCandidates(
  bb: Browserbase,
  topic: string,
  config: RuntimeConfig
): Promise<DiscoveryResult> {
  const queries = buildSearchQueries(topic, config);
  const candidates: SearchCandidate[] = [];
  let rawResultCount = 0;

  for (const [queryIndex, query] of queries.entries()) {
    console.log(`  • Query ${queryIndex + 1}/${queries.length}: ${query}`);
    const response = await searchWithRetry(
      bb,
      query,
      config.searchResultsPerQuery,
      config.searchRetryAttempts,
      config.retryBaseDelayMs
    );

    rawResultCount += response.results.length;

    for (const [rank, result] of response.results.entries()) {
      const canonicalUrl = canonicalizeUrl(result.url);
      if (!canonicalUrl) {
        continue;
      }

      candidates.push({
        title: result.title?.trim() || result.url,
        url: result.url,
        canonicalUrl,
        domain: extractDomain(canonicalUrl),
        query,
        queryIndex,
        rank,
      });
    }

    console.log(`    ${response.results.length} results`);
  }

  const uniqueCandidates = dedupeCandidates(candidates);
  const selectedCandidates = selectDiverseCandidates(
    uniqueCandidates,
    config.maxCandidatesForFetch,
    config.maxPerDomain
  );

  return {
    queries,
    rawResultCount,
    uniqueCandidates,
    selectedCandidates,
  };
}
