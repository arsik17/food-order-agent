import type { z } from "zod";
import type { ModelId, ProviderName } from "./models.ts";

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

export type CompletionResult = {
  text: string;
  stopReason: StopReason;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
};

export interface LlmProvider {
  name: ProviderName;
  complete(request: CompletionRequest): Promise<CompletionResult>;
}

// one paid model call, as it goes to the llm_calls log
export type LlmCall = {
  provider: ProviderName;
  model: ModelId;
  promptVersion: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  costUsd: number;
  response: string;
};
