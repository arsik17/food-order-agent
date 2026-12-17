import { GoogleGenAI } from "@google/genai";
import { type Embedder, type EmbeddingModelId, embeddingCostUsd } from "./embeddings.ts";
import { MAX_RETRIES, REQUEST_TIMEOUT_MS } from "./types.ts";

// the api takes at most 100 texts in one request
const BATCH = 100;

export function createGoogleEmbedder(apiKey: string, model: EmbeddingModelId, dimensions: number): Embedder {
  const client = new GoogleGenAI({
    apiKey,
    httpOptions: { timeout: REQUEST_TIMEOUT_MS, retryOptions: { attempts: MAX_RETRIES + 1 } },
  });

  return {
    provider: "google",
    model,

    async embed(texts, purpose) {
      const startedAt = performance.now();
      const vectors: number[][] = [];
      let tokens = 0;
      for (let start = 0; start < texts.length; start += BATCH) {
        const response = await client.models.embedContent({
          model,
          contents: texts.slice(start, start + BATCH),
          config: {
            outputDimensionality: dimensions,
            taskType: purpose === "query" ? "RETRIEVAL_QUERY" : "RETRIEVAL_DOCUMENT",
          },
        });
        vectors.push(...(response.embeddings ?? []).map((embedding) => embedding.values ?? []));
        tokens += response.usageMetadata?.promptTokenCount ?? 0;
      }
      return {
        vectors,
        tokens,
        latencyMs: Math.round(performance.now() - startedAt),
        costUsd: embeddingCostUsd(model, tokens),
      };
    },
  };
}
