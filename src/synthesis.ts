import OpenAI from "openai";

import { chunkArray } from "./async";
import type { RuntimeConfig, SourcePage } from "./types";

function formatSourceBlock(source: SourcePage): string {
  return `[Source ${source.sourceId}] ${source.title}
URL: ${source.url}
Domain: ${source.domain}
Discovered via query: ${source.query}

${source.content}`;
}

async function summarizeChunk(
  openai: OpenAI,
  topic: string,
  chunk: SourcePage[],
  config: RuntimeConfig
): Promise<string> {
  const chunkContent = chunk.map(formatSourceBlock).join("\n\n---\n\n");

  const completion = await openai.chat.completions.create({
    model: config.openaiModel,
    temperature: 0.2,
    messages: [
      {
        role: "system",
        content: `You are preparing evidence notes from a subset of research sources.

Output markdown with these sections:
1. **Key Facts** — 4-8 bullets with source citations [Source N]
2. **Agreements** — 2-4 bullets where multiple sources align
3. **Disagreements & Caveats** — 1-3 bullets with citations

Rules:
- Every bullet must include citations.
- Only cite source IDs present in the input.
- Do not invent facts beyond provided source excerpts.`,
      },
      {
        role: "user",
        content: `Research topic: "${topic}"\n\n${chunkContent}`,
      },
    ],
  });

  const content = completion.choices[0]?.message?.content?.trim();

  if (!content) {
    throw new Error("OpenAI returned an empty chunk summary.");
  }

  return content;
}

export async function synthesizeBrief(
  openai: OpenAI,
  topic: string,
  sources: SourcePage[],
  config: RuntimeConfig
): Promise<{ brief: string; chunkSummaries: string[] }> {
  const chunks = chunkArray(sources, config.summaryChunkSize);
  const chunkSummaries: string[] = [];

  for (const [index, chunk] of chunks.entries()) {
    console.log(
      `  • Summarizing chunk ${index + 1}/${chunks.length} (${chunk.length} sources)`
    );
    const chunkSummary = await summarizeChunk(openai, topic, chunk, config);
    chunkSummaries.push(chunkSummary);
  }

  const sourceCatalog = sources
    .map(
      (source) =>
        `[Source ${source.sourceId}] ${source.title}\nURL: ${source.url}\nDomain: ${source.domain}`
    )
    .join("\n\n");

  const chunkNotes = chunkSummaries
    .map((summary, index) => `[Chunk ${index + 1}]\n${summary}`)
    .join("\n\n---\n\n");

  const completion = await openai.chat.completions.create({
    model: config.openaiModel,
    temperature: 0.2,
    messages: [
      {
        role: "system",
        content: `You are a research analyst synthesizing a final brief from evidence notes.

Produce a structured markdown brief with:
1. **Executive Summary** — 2-3 sentences
2. **Key Findings** — bullet points with citation(s) [Source N]
3. **Themes & Consensus** — what multiple sources agree on
4. **Open Questions & Contradictions** — unresolved issues and weak evidence
5. **Sources** — numbered list with source ID, title, and URL

Rules:
- Cite every non-trivial claim.
- Only use source IDs in the source catalog.
- Be specific and concrete.`,
      },
      {
        role: "user",
        content: `Research topic: "${topic}"

Evidence notes:
${chunkNotes}

Source catalog:
${sourceCatalog}`,
      },
    ],
  });

  const brief = completion.choices[0]?.message?.content?.trim();

  if (!brief) {
    throw new Error("OpenAI returned an empty final brief.");
  }

  return {
    brief,
    chunkSummaries,
  };
}
