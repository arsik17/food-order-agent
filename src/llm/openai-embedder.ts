import OpenAI from "openai";
import {
  EMBEDDING_DIMENSIONS,
  EMBEDDING_MODEL,
  type Embedder,
  type EmbeddingModelId,
  embeddingCostUsd,
} from "./embeddings.ts";
import { MAX_RETRIES, REQUEST_TIMEOUT_MS } from "./types.ts";

export type EmbedderLimits = { timeoutMs: number; maxRetries: number };

// scripts embed the whole menu in one call and can wait; the bot passes tighter limits
export function createOpenAiEmbedder(
  apiKey: string,
  model: EmbeddingModelId = EMBEDDING_MODEL,
  dimensions = EMBEDDING_DIMENSIONS,
  limits: EmbedderLimits = { timeoutMs: REQUEST_TIMEOUT_MS, maxRetries: MAX_RETRIES },
): Embedder {
  const client = new OpenAI({ apiKey, timeout: limits.timeoutMs, maxRetries: limits.maxRetries });

  return {
    provider: "openai",
    model,

    async embed(texts) {
      const startedAt = performance.now();
      const response = await client.embeddings.create({ model, input: texts, dimensions });
      const latencyMs = Math.round(performance.now() - startedAt);
      const tokens = response.usage.prompt_tokens;
      return {
        vectors: response.data.toSorted((a, b) => a.index - b.index).map((entry) => entry.embedding),
        tokens,
        latencyMs,
        costUsd: embeddingCostUsd(model, tokens),
      };
    },
  };
}
