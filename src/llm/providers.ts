import { config } from "../config.ts";
import { createAnthropicProvider } from "./anthropic.ts";
import { createGoogleProvider } from "./google.ts";
import type { ProviderName } from "./models.ts";
import { createOpenAiProvider } from "./openai.ts";
import type { LlmProvider } from "./types.ts";

export function createProvider(name: ProviderName, options: { cacheSystem?: boolean } = {}): LlmProvider {
  switch (name) {
    case "anthropic":
      return createAnthropicProvider(config.ANTHROPIC_API_KEY, options);
    case "google":
      return createGoogleProvider(requireKey(config.GEMINI_API_KEY, "GEMINI_API_KEY"));
    case "openai":
      return createOpenAiProvider(requireKey(config.OPENAI_API_KEY, "OPENAI_API_KEY"));
  }
}

function requireKey(key: string | undefined, name: string): string {
  if (!key) {
    throw new Error(`${name} is not set`);
  }
  return key;
}
