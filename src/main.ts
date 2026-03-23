import { Browserbase } from "@browserbasehq/sdk";
import { writeFileSync } from "node:fs";
import OpenAI from "openai";

import { mapWithConcurrency } from "./async";
import {
  buildConfig,
  createFilename,
  DEFAULT_TOPIC,
  requireEnv,
} from "./config";
import { buildRetrievalDiagnostics } from "./diagnostics";
import { discoverCandidates } from "./discovery";
import { fetchCandidateWithRetry, selectDiversePages } from "./fetch";
import { synthesizeBrief } from "./synthesis";
import type { FetchOutcome, FetchedPage, SourcePage } from "./types";

function collectSuccessfulPages(outcomes: FetchOutcome[]): FetchedPage[] {
  const successfulPages: FetchedPage[] = [];

  for (const outcome of outcomes) {
    if (outcome.ok) {
      successfulPages.push(outcome.page);
    }
  }

  return successfulPages;
}

export async function main(): Promise<void> {
  const config = buildConfig();

  const bb = new Browserbase({ apiKey: requireEnv("BROWSERBASE_API_KEY") });
  const openai = new OpenAI({ apiKey: requireEnv("OPENAI_API_KEY") });

  const topic = process.argv.slice(2).join(" ").trim() || DEFAULT_TOPIC;

  console.log(`\n🔍 Researching: "${topic}"\n`);

  console.log("── Step 1: Search + Discover ───────────────");

  const discovery = await discoverCandidates(bb, topic, config);

  console.log(
    `\nDiscovery summary: ${discovery.rawResultCount} raw hits → ${discovery.uniqueCandidates.length} unique URLs → ${discovery.selectedCandidates.length} fetch candidates\n`
  );

  if (discovery.selectedCandidates.length === 0) {
    throw new Error("No valid candidates discovered from Search results.");
  }

  console.log("── Step 2: Fetch ───────────────────────────");

  const outcomes = await mapWithConcurrency(
    discovery.selectedCandidates,
    config.fetchConcurrency,
    async (candidate, index) => {
      const outcome = await fetchCandidateWithRetry(bb, candidate, config);
      const progress = `[${index + 1}/${discovery.selectedCandidates.length}]`;

      if (outcome.ok) {
        const proxySuffix = outcome.usedProxy ? ", proxy retry" : "";
        console.log(
          `  ✓ ${progress} ${candidate.title} (${outcome.page.extractedCharCount.toLocaleString()} chars${proxySuffix})`
        );
      } else {
        const status = outcome.statusCode ? ` [${outcome.statusCode}]` : "";
        console.log(
          `  ✗ ${progress} ${candidate.title}${status} — ${outcome.reason}`
        );
      }

      return outcome;
    }
  );

  const successfulPages = collectSuccessfulPages(outcomes);

  if (successfulPages.length === 0) {
    throw new Error("No pages fetched with usable content.");
  }

  const selectedForSummary = selectDiversePages(
    successfulPages,
    config.maxSourcesForSummary,
    config.maxPerDomain
  );
  const sources: SourcePage[] = selectedForSummary.map((page, index) => ({
    ...page,
    sourceId: index + 1,
  }));

  console.log(
    `\nFetch summary: ${successfulPages.length} successful pages, ${sources.length} selected for synthesis\n`
  );

  console.log("── Step 3: Summarize ───────────────────────\n");

  const { brief } = await synthesizeBrief(openai, topic, sources, config);

  const diagnostics = buildRetrievalDiagnostics(
    topic,
    config,
    discovery,
    outcomes,
    sources
  );
  const report = `${brief}\n\n---\n\n${diagnostics}\n`;

  console.log(report);

  const filename = createFilename(topic);
  writeFileSync(filename, report, "utf-8");
  console.log(`\n📄 Saved to ${filename}`);
}
