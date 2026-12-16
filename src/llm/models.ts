import type { TokenUsage } from "./types.ts";

export type ProviderName = "anthropic";

type ModelInfo = {
  provider: ProviderName;
  inputUsdPerMillion: number;
  outputUsdPerMillion: number;
  cacheReadUsdPerMillion: number;
  cacheWriteUsdPerMillion: number;
};

// prices from the anthropic pricing page, december 2026. cache writes are for the 5 minute cache
export const MODELS = {
  "claude-haiku-5-5": {
    provider: "anthropic",
    inputUsdPerMillion: 0.1,
    outputUsdPerMillion: 0.5,
    cacheReadUsdPerMillion: 0.01,
    cacheWriteUsdPerMillion: 0.125,
  },
  "claude-sonnet-5-5": {
    provider: "anthropic",
    inputUsdPerMillion: 2,
    outputUsdPerMillion: 10,
    cacheReadUsdPerMillion: 0.1,
    cacheWriteUsdPerMillion: 2.5,
  },
  "claude-opus-5-5": {
    provider: "anthropic",
    inputUsdPerMillion: 4,
    outputUsdPerMillion: 20,
    cacheReadUsdPerMillion: 0.2,
    cacheWriteUsdPerMillion: 5,
  },
} as const satisfies Record<string, ModelInfo>;

export type ModelId = keyof typeof MODELS;

export const DEFAULT_MODEL: ModelId = "claude-haiku-5-5";

export function costUsd(model: ModelId, usage: TokenUsage): number {
  const price = MODELS[model];
  const cost =
    (usage.inputTokens * price.inputUsdPerMillion +
      usage.outputTokens * price.outputUsdPerMillion +
      usage.cacheReadTokens * price.cacheReadUsdPerMillion +
      usage.cacheWriteTokens * price.cacheWriteUsdPerMillion) /
    1_000_000;
  return Number(cost.toFixed(6));
}
