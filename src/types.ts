export type RuntimeConfig = {
  searchResultsPerQuery: number;
  maxSearchQueries: number;
  maxCandidatesForFetch: number;
  maxPerDomain: number;
  fetchConcurrency: number;
  maxFetchAttempts: number;
  searchRetryAttempts: number;
  retryBaseDelayMs: number;
  minContentChars: number;
  maxCharsPerPage: number;
  maxSourcesForSummary: number;
  summaryChunkSize: number;
  openaiModel: string;
  proxyRetryEnabled: boolean;
  proxyRetryAttempt: number;
  extraSearchQueries: string[];
};

export type SearchCandidate = {
  title: string;
  url: string;
  canonicalUrl: string;
  domain: string;
  query: string;
  queryIndex: number;
  rank: number;
};

export type FetchedPage = {
  title: string;
  url: string;
  canonicalUrl: string;
  domain: string;
  query: string;
  content: string;
  extractedCharCount: number;
};

export type SourcePage = FetchedPage & {
  sourceId: number;
};

export type FetchSuccess = {
  ok: true;
  candidate: SearchCandidate;
  page: FetchedPage;
  attempts: number;
  usedProxy: boolean;
  statusCode: number;
  contentType: string;
};

export type FetchFailure = {
  ok: false;
  candidate: SearchCandidate;
  attempts: number;
  reason: string;
  statusCode?: number;
  contentType?: string;
};

export type FetchOutcome = FetchSuccess | FetchFailure;

export type DiscoveryResult = {
  queries: string[];
  rawResultCount: number;
  uniqueCandidates: SearchCandidate[];
  selectedCandidates: SearchCandidate[];
};
