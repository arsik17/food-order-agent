import OpenAI from "openai";
import { toResponseInputItems } from "openai/lib/responses/ResponseInputItems";
import { z } from "zod";
import {
  type ChatMessage,
  type CompletionRequest,
  type CompletionResult,
  type LlmProvider,
  MAX_RETRIES,
  REQUEST_TIMEOUT_MS,
  type StopReason,
  type ToolCall,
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

function toInput(messages: ChatMessage[]): OpenAI.Responses.ResponseInputItem[] {
  return messages.flatMap(toInputItems);
}

function toInputItems(message: ChatMessage): OpenAI.Responses.ResponseInputItem[] {
  switch (message.role) {
    case "user":
      return [{ role: "user", content: message.content }];
    case "assistant":
      // the saved output keeps the reasoning items, which the model needs to go on after a tool call
      if (message.providerData) {
        return toResponseInputItems(message.providerData as OpenAI.Responses.ResponseOutputItem[]);
      }
      return [
        ...(message.content ? [{ role: "assistant" as const, content: message.content }] : []),
        ...(message.toolCalls ?? []).map((call) => ({
          type: "function_call" as const,
          call_id: call.id,
          name: call.name,
          arguments: JSON.stringify(call.input),
        })),
      ];
    case "tool":
      return message.results.map((result) => ({
        type: "function_call_output" as const,
        call_id: result.callId,
        output: result.isError ? `error: ${result.content}` : result.content,
      }));
  }
}

// arguments come as a json string. a broken one goes to the tool as it is, and the tool's schema rejects it
function parseArguments(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function toToolCalls(response: OpenAI.Responses.Response): ToolCall[] {
  return response.output
    .filter((item) => item.type === "function_call")
    .map((item) => ({ id: item.call_id, name: item.name, input: parseArguments(item.arguments) }));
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
      const startedAt = performance.now();
      const response = await client.responses.create(
        {
          model: request.model,
          instructions: request.system,
          input: toInput(request.messages),
          max_output_tokens: request.maxTokens ?? DEFAULT_MAX_TOKENS,
          ...(request.tools && {
            tools: request.tools.map((tool) => ({
              type: "function" as const,
              name: tool.name,
              description: tool.description,
              parameters: z.toJSONSchema(tool.inputSchema, { reused: "inline" }) as Record<string, unknown>,
              // strict mode wants every field required. our tools check their input with zod anyway
              strict: false,
            })),
          }),
          ...(request.outputSchema && {
            text: {
              format: {
                type: "json_schema",
                name: "answer",
                strict: true,
                schema: toStrictSchema(request.outputSchema),
              },
            },
          }),
        },
        { timeout: request.timeoutMs ?? REQUEST_TIMEOUT_MS },
      );
      const latencyMs = Math.round(performance.now() - startedAt);

      const toolCalls = toToolCalls(response);
      const stopReason = toolCalls.length > 0 ? "tool_use" : toStopReason(response);
      const text = request.outputSchema ? unwrapResult(response.output_text) : response.output_text;

      const usage = response.usage;
      const cachedTokens = usage?.input_tokens_details.cached_tokens ?? 0;
      return {
        text,
        stopReason,
        toolCalls,
        providerData: response.output,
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
