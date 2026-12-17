import OpenAI from "openai";
import {
  EMBEDDING_DIMENSIONS,
  EMBEDDING_MODEL,
  type Embedder,
  type EmbeddingModelId,
  embeddingCostUsd,
} from "./embeddings.ts";
import { MAX_RETRIES, REQUEST_TIMEOUT_MS } from "./types.ts";

export function createOpenAiEmbedder(
  apiKey: string,
  model: EmbeddingModelId = EMBEDDING_MODEL,
  dimensions = EMBEDDING_DIMENSIONS,
): Embedder {
  const client = new OpenAI({ apiKey, timeout: REQUEST_TIMEOUT_MS, maxRetries: MAX_RETRIES });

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
