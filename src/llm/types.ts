import type { z } from "zod";
import type { ModelId, ProviderName } from "./models.ts";

// the first call with a new output schema can take 15-25 s while the api compiles it, so 40 s leaves room
export const REQUEST_TIMEOUT_MS = 40_000;
// one retry for a dropped connection or a 5xx. more would keep the customer waiting
export const MAX_RETRIES = 1;

export type ChatMessage = {
  role: "user" | "assistant";
  content: string;
};

export type CompletionRequest = {
  model: ModelId;
  system: string;
  messages: ChatMessage[];
  maxTokens?: number;
  // provider forces the reply into this shape, the caller still validates it
  outputSchema?: z.ZodType;
};

export type StopReason = "end" | "max_tokens" | "refusal" | "other";

export type TokenUsage = {
  // input that was not read from the cache
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
};

export type CompletionResult = TokenUsage & {
  text: string;
  stopReason: StopReason;
  latencyMs: number;
};

export interface LlmProvider {
  name: ProviderName;
  complete(request: CompletionRequest): Promise<CompletionResult>;
}

// one paid model call, as it goes to the llm_calls log
export type LlmCall = TokenUsage & {
  provider: ProviderName;
  model: ModelId;
  promptVersion: string;
  latencyMs: number;
  costUsd: number;
  response: string;
};
