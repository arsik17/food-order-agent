import { costUsd, type ModelId } from "./models.ts";
import type { CompletionResult, LlmCall, LlmProvider } from "./types.ts";

// turns one completion into the record that goes to the llm_calls log
export function toLlmCall(
  provider: LlmProvider,
  model: ModelId,
  promptVersion: string,
  result: CompletionResult,
): LlmCall {
  return {
    provider: provider.name,
    model,
    promptVersion,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    cacheReadTokens: result.cacheReadTokens,
    cacheWriteTokens: result.cacheWriteTokens,
    latencyMs: result.latencyMs,
    costUsd: costUsd(model, result),
    // a turn that only calls tools has no text, so the calls themselves are kept
    response: result.text || JSON.stringify(result.toolCalls),
  };
}

// a call that threw reports no usage, so it is logged with its time and zero tokens.
// its real cost is unknown; the maxTokens of the request bounds it
export function failedLlmCall(
  provider: LlmProvider,
  model: ModelId,
  promptVersion: string,
  latencyMs: number,
): LlmCall {
  return {
    provider: provider.name,
    model,
    promptVersion,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    latencyMs,
    costUsd: 0,
    response: "",
  };
}

// carries the calls made before a failure, the failed one last, so they still reach the llm_calls log
export class LlmCallError extends Error {
  readonly calls: LlmCall[];

  constructor(cause: unknown, calls: LlmCall[]) {
    super(cause instanceof Error ? cause.message : String(cause), { cause });
    this.calls = calls;
  }
}
