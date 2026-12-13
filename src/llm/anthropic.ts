import Anthropic from "@anthropic-ai/sdk";
import { transformJSONSchema } from "@anthropic-ai/sdk/lib/transform-json-schema";
import { z } from "zod";
import type { CompletionRequest, CompletionResult, LlmProvider, StopReason } from "./types.ts";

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

export function createAnthropicProvider(apiKey: string): LlmProvider {
  const client = new Anthropic({ apiKey });

  return {
    name: "anthropic",

    async complete(request: CompletionRequest): Promise<CompletionResult> {
      const startedAt = performance.now();
      const response = await client.messages.create({
        model: request.model,
        max_tokens: request.maxTokens ?? DEFAULT_MAX_TOKENS,
        system: request.system,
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
        latencyMs,
      };
    },
  };
}
