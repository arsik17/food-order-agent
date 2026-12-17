import type { ProviderName } from "./models.ts";

// the menu and the messages must use the same model: vectors from different models cannot be compared
export const EMBEDDING_MODEL = "text-embedding-3-small";
// 256 numbers instead of the default 1536 keep the menu vectors small enough for a json file in git.
// openai shortens them on its side, and its docs say they keep their meaning
export const EMBEDDING_DIMENSIONS = 256;
// from the openai pricing page, december 2026
const USD_PER_MILLION = 0.02;

export type EmbeddingResult = {
  // in the order of the texts
  vectors: number[][];
  tokens: number;
  latencyMs: number;
  costUsd: number;
};

export interface Embedder {
  provider: ProviderName;
  model: typeof EMBEDDING_MODEL;
  embed(texts: string[]): Promise<EmbeddingResult>;
}

export function embeddingCostUsd(tokens: number): number {
  return Number(((tokens * USD_PER_MILLION) / 1_000_000).toFixed(6));
}
