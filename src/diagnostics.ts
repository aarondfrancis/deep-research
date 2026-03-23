import type {
  DiscoveryResult,
  FetchOutcome,
  RuntimeConfig,
  SourcePage,
} from "./types";

export function buildRetrievalDiagnostics(
  topic: string,
  config: RuntimeConfig,
  discovery: DiscoveryResult,
  outcomes: FetchOutcome[],
  includedSources: SourcePage[]
): string {
  const successfulFetches = outcomes.filter((outcome) => outcome.ok).length;
  const failedFetches = outcomes.filter((outcome) => !outcome.ok);
  const domains = new Set(includedSources.map((source) => source.domain));

  const lines: string[] = [
    "## Retrieval Diagnostics",
    `- Topic: ${topic}`,
    `- Search queries executed: ${discovery.queries.length}`,
    `- Search results collected (raw): ${discovery.rawResultCount}`,
    `- Unique URLs after canonicalization + dedupe: ${discovery.uniqueCandidates.length}`,
    `- Candidates selected for fetch: ${discovery.selectedCandidates.length}`,
    `- Successful fetches: ${successfulFetches}`,
    `- Failed/skipped fetches: ${failedFetches.length}`,
    `- Sources included in synthesis: ${includedSources.length}`,
    `- Distinct domains in synthesis: ${domains.size}`,
    `- Fetch concurrency: ${config.fetchConcurrency}`,
    `- Max fetch attempts: ${config.maxFetchAttempts}`,
    "",
    "### Search Queries",
    ...discovery.queries.map((query, index) => `${index + 1}. ${query}`),
    "",
    "### Included Sources",
    ...includedSources.map(
      (source) =>
        `${source.sourceId}. [Source ${source.sourceId}] ${source.title} — ${source.url} (${source.domain})`
    ),
  ];

  if (failedFetches.length > 0) {
    lines.push(
      "",
      "### Failed Or Skipped Fetches",
      ...failedFetches.slice(0, 15).map((outcome, index) => {
        const status = outcome.statusCode ? ` [${outcome.statusCode}]` : "";
        return `${index + 1}. ${outcome.candidate.title}${status} — ${outcome.reason} (${outcome.candidate.url})`;
      })
    );
  }

  return lines.join("\n");
}
