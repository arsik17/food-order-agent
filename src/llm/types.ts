import type { z } from "zod";
import type { EmbeddingModelId } from "./embeddings.ts";
import type { ModelId, ProviderName } from "./models.ts";

// the first call with a new output schema can take 15-25 s while the api compiles it, so 40 s leaves room
export const REQUEST_TIMEOUT_MS = 40_000;
// one retry for a dropped connection or a 5xx. more would keep the customer waiting
export const MAX_RETRIES = 1;

export type ToolDefinition = {
  name: string;
  description: string;
  inputSchema: z.ZodType;
};

export type ToolCall = {
  id: string;
  name: string;
  // checked against the tool's schema by whoever runs the tool
  input: unknown;
};

export type ToolResult = {
  callId: string;
  content: string;
  isError?: boolean;
};

export type ChatMessage =
  | { role: "user"; content: string }
  | {
      role: "assistant";
      content: string;
      toolCalls?: ToolCall[];
      // the provider's own copy of this turn, thinking included. the same adapter sends it back unchanged,
      // because a model that thinks loses its reasoning when its earlier turn is rebuilt from text only
      providerData?: unknown;
    }
  | { role: "tool"; results: ToolResult[] };

export type CompletionRequest = {
  model: ModelId;
  system: string;
  messages: ChatMessage[];
  maxTokens?: number;
  // provider forces the reply into this shape, the caller still validates it
  outputSchema?: z.ZodType;
  // replaces REQUEST_TIMEOUT_MS for this call, for calls that should give up sooner
  timeoutMs?: number;
  tools?: ToolDefinition[];
};

export type StopReason = "end" | "tool_use" | "max_tokens" | "refusal" | "other";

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
  toolCalls: ToolCall[];
  // see ChatMessage: put it into the next request's assistant turn as it is
  providerData?: unknown;
  latencyMs: number;
};

export interface LlmProvider {
  name: ProviderName;
  complete(request: CompletionRequest): Promise<CompletionResult>;
}

// one paid model call, as it goes to the llm_calls log
export type LlmCall = TokenUsage & {
  provider: ProviderName;
  // a chat model, or the embedding model for a menu search
  model: ModelId | EmbeddingModelId;
  promptVersion: string;
  latencyMs: number;
  costUsd: number;
  response: string;
};
