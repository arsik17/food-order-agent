import Anthropic from "@anthropic-ai/sdk";
import { transformJSONSchema } from "@anthropic-ai/sdk/lib/transform-json-schema";
import { z } from "zod";
import {
  type CompletionRequest,
  type CompletionResult,
  type LlmProvider,
  MAX_RETRIES,
  REQUEST_TIMEOUT_MS,
  type StopReason,
} from "./types.ts";

const DEFAULT_MAX_TOKENS = 16_000;

function toStopReason(reason: Anthropic.Message["stop_reason"]): StopReason {
  switch (reason) {
    case "end_turn":
      return "end";
    case "max_tokens":
      return "max_tokens";
    case "refusal":
      return "refusal";
    default:
      return "other";
  }
}

// sdk's zodOutputFormat puts shared parts into $defs, and the api rejects $defs inside anyOf
function toOutputFormat(schema: z.ZodType): Anthropic.JSONOutputFormat {
  const jsonSchema = z.toJSONSchema(schema, { reused: "inline" });
  return { type: "json_schema", schema: transformJSONSchema(jsonSchema) };
}

// the system prompt (rules and menu) is the same for every message of a restaurant, so by default it is cached
export function createAnthropicProvider(apiKey: string, options: { cacheSystem?: boolean } = {}): LlmProvider {
  const client = new Anthropic({ apiKey, timeout: REQUEST_TIMEOUT_MS, maxRetries: MAX_RETRIES });
  const cacheSystem = options.cacheSystem ?? true;

  return {
    name: "anthropic",

    async complete(request: CompletionRequest): Promise<CompletionResult> {
      const startedAt = performance.now();
      const response = await client.messages.create({
        model: request.model,
        max_tokens: request.maxTokens ?? DEFAULT_MAX_TOKENS,
        system: cacheSystem
          ? [{ type: "text", text: request.system, cache_control: { type: "ephemeral" } }]
          : request.system,
        messages: request.messages,
        ...(request.outputSchema && {
          output_config: { format: toOutputFormat(request.outputSchema) },
        }),
      });
      const latencyMs = Math.round(performance.now() - startedAt);

      const text = response.content
        .filter((block) => block.type === "text")
        .map((block) => block.text)
        .join("");

      return {
        text,
        stopReason: toStopReason(response.stop_reason),
        inputTokens: response.usage.input_tokens,
        outputTokens: response.usage.output_tokens,
        cacheReadTokens: response.usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: response.usage.cache_creation_input_tokens ?? 0,
        latencyMs,
      };
    },
  };
}
