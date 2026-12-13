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
