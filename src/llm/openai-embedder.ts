import OpenAI from "openai";
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL, type Embedder, embeddingCostUsd } from "./embeddings.ts";
import { MAX_RETRIES, REQUEST_TIMEOUT_MS } from "./types.ts";

export function createOpenAiEmbedder(apiKey: string): Embedder {
  const client = new OpenAI({ apiKey, timeout: REQUEST_TIMEOUT_MS, maxRetries: MAX_RETRIES });

  return {
    provider: "openai",
    model: EMBEDDING_MODEL,

    async embed(texts) {
      const startedAt = performance.now();
      const response = await client.embeddings.create({
        model: EMBEDDING_MODEL,
        input: texts,
        dimensions: EMBEDDING_DIMENSIONS,
      });
      const latencyMs = Math.round(performance.now() - startedAt);
      const tokens = response.usage.prompt_tokens;
      return {
        vectors: response.data.toSorted((a, b) => a.index - b.index).map((entry) => entry.embedding),
        tokens,
        latencyMs,
        costUsd: embeddingCostUsd(tokens),
      };
    },
  };
}
