import OpenAI from "openai";
import { z } from "zod";
import {
  type CompletionRequest,
  type CompletionResult,
  type LlmProvider,
  MAX_RETRIES,
  plainText,
  REQUEST_TIMEOUT_MS,
  type StopReason,
} from "./types.ts";

const DEFAULT_MAX_TOKENS = 16_000;

// strict structured outputs need an object at the root and anyOf instead of oneOf,
// so the schema is wrapped into { result } here and unwrapped from the answer below
function toStrictSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _, oneOf, ...rest } = z.toJSONSchema(schema, { reused: "inline" }) as Record<string, unknown>;
  const inner = oneOf ? { ...rest, anyOf: oneOf } : rest;
  return { type: "object", properties: { result: inner }, required: ["result"], additionalProperties: false };
}

// a broken answer is passed on as is: extractOrder reports it as invalid output
function unwrapResult(text: string): string {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === "object" && parsed !== null && "result" in parsed) {
      return JSON.stringify(parsed.result);
    }
  } catch {
    return text;
  }
  return text;
}

function toStopReason(response: OpenAI.Responses.Response): StopReason {
  const refused = response.output.some(
    (item) => item.type === "message" && item.content.some((part) => part.type === "refusal"),
  );
  if (refused || response.incomplete_details?.reason === "content_filter") {
    return "refusal";
  }
  if (response.incomplete_details?.reason === "max_output_tokens") {
    return "max_tokens";
  }
  return response.status === "completed" ? "end" : "other";
}

export function createOpenAiProvider(apiKey: string): LlmProvider {
  const client = new OpenAI({ apiKey, timeout: REQUEST_TIMEOUT_MS, maxRetries: MAX_RETRIES });

  return {
    name: "openai",

    async complete(request: CompletionRequest): Promise<CompletionResult> {
      if (request.tools) {
        throw new Error("tools are not supported by the openai adapter yet");
      }
      const startedAt = performance.now();
      const response = await client.responses.create({
        model: request.model,
        instructions: request.system,
        input: request.messages.map((message) => ({
          role: message.role === "assistant" ? "assistant" : "user",
          content: plainText(message),
        })),
        max_output_tokens: request.maxTokens ?? DEFAULT_MAX_TOKENS,
        ...(request.outputSchema && {
          text: {
            format: { type: "json_schema", name: "answer", strict: true, schema: toStrictSchema(request.outputSchema) },
          },
        }),
      });
      const latencyMs = Math.round(performance.now() - startedAt);

      const stopReason = toStopReason(response);
      const text = request.outputSchema ? unwrapResult(response.output_text) : response.output_text;

      const usage = response.usage;
      const cachedTokens = usage?.input_tokens_details.cached_tokens ?? 0;
      return {
        text,
        stopReason,
        toolCalls: [],
        // input count includes the cached part, so it is taken out to match how anthropic reports input
        inputTokens: (usage?.input_tokens ?? 0) - cachedTokens,
        // reasoning tokens are already part of output_tokens
        outputTokens: usage?.output_tokens ?? 0,
        cacheReadTokens: cachedTokens,
        cacheWriteTokens: usage?.input_tokens_details.cache_write_tokens ?? 0,
        latencyMs,
      };
    },
  };
}
