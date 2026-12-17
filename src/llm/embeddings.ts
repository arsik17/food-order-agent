import type { ProviderName } from "./models.ts";

type EmbeddingModelInfo = {
  provider: ProviderName;
  // null when the price page did not list it at the time of the comparison
  usdPerMillion: number | null;
};

// from the openai and gemini pricing pages, december 2026
export const EMBEDDING_MODELS = {
  "text-embedding-3-small": { provider: "openai", usdPerMillion: 0.02 },
  "text-embedding-3-large": { provider: "openai", usdPerMillion: 0.13 },
  "gemini-embedding-001": { provider: "google", usdPerMillion: null },
} as const satisfies Record<string, EmbeddingModelInfo>;

export type EmbeddingModelId = keyof typeof EMBEDDING_MODELS;

// the menu and the messages must use the same model: vectors from different models cannot be compared.
// the small model missed short slang and transliteration: "фила", "пепси" and "колу" found rolls and cocoa.
// the large one finds them, and a whole menu still costs a fraction of a cent. npm run eval:embeddings compares them
export const EMBEDDING_MODEL: EmbeddingModelId = "text-embedding-3-large";
// 256 numbers instead of the default 3072 keep the menu vectors small enough for a json file in git.
// the providers shorten them on their side, and their docs say they keep their meaning
export const EMBEDDING_DIMENSIONS = 256;

export type EmbeddingResult = {
  // in the order of the texts
  vectors: number[][];
  tokens: number;
  latencyMs: number;
  costUsd: number;
};

// some models embed a search query and a searched document differently, the others ignore it
export type EmbeddingPurpose = "query" | "document";

export interface Embedder {
  provider: ProviderName;
  model: EmbeddingModelId;
  embed(texts: string[], purpose: EmbeddingPurpose): Promise<EmbeddingResult>;
}

export function embeddingCostUsd(model: EmbeddingModelId, tokens: number): number {
  const price = EMBEDDING_MODELS[model].usdPerMillion ?? 0;
  return Number(((tokens * price) / 1_000_000).toFixed(6));
}
