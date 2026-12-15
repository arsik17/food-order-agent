export type ProviderName = "anthropic";

type ModelInfo = {
  provider: ProviderName;
  inputUsdPerMillion: number;
  outputUsdPerMillion: number;
};

// prices from the anthropic pricing page, december 2026
export const MODELS = {
  "claude-haiku-5-5": { provider: "anthropic", inputUsdPerMillion: 0.1, outputUsdPerMillion: 0.5 },
  "claude-sonnet-5-5": { provider: "anthropic", inputUsdPerMillion: 2, outputUsdPerMillion: 10 },
  "claude-opus-5-5": { provider: "anthropic", inputUsdPerMillion: 4, outputUsdPerMillion: 20 },
} as const satisfies Record<string, ModelInfo>;

export type ModelId = keyof typeof MODELS;

export const DEFAULT_MODEL: ModelId = "claude-haiku-5-5";

export function costUsd(model: ModelId, inputTokens: number, outputTokens: number): number {
  const { inputUsdPerMillion, outputUsdPerMillion } = MODELS[model];
  const cost = (inputTokens * inputUsdPerMillion + outputTokens * outputUsdPerMillion) / 1_000_000;
  return Number(cost.toFixed(6));
}
