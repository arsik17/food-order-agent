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
