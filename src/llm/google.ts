import { randomUUID } from "node:crypto";
import { type Content, FinishReason, type GenerateContentResponse, GoogleGenAI } from "@google/genai";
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

function toStopReason(response: GenerateContentResponse): StopReason {
  // a blocked prompt comes back with no candidates at all
  if (response.promptFeedback?.blockReason) {
    return "refusal";
  }
  switch (response.candidates?.[0]?.finishReason) {
    case FinishReason.STOP:
      return "end";
    case FinishReason.MAX_TOKENS:
      return "max_tokens";
    case FinishReason.SAFETY:
    case FinishReason.PROHIBITED_CONTENT:
    case FinishReason.BLOCKLIST:
    case FinishReason.SPII:
      return "refusal";
    default:
      return "other";
  }
}

// a gemini tool result needs the tool name, and our result has only the call id,
// so the names are taken from the calls of the earlier assistant turns
function toContents(messages: ChatMessage[]): Content[] {
  const toolNames = new Map<string, string>();
  return messages.map((message) => toContent(message, toolNames));
}

function toContent(message: ChatMessage, toolNames: Map<string, string>): Content {
  switch (message.role) {
    case "user":
      return { role: "user", parts: [{ text: message.content }] };
    case "assistant":
      for (const call of message.toolCalls ?? []) {
        toolNames.set(call.id, call.name);
      }
      if (message.providerData) {
        return message.providerData as Content;
      }
      return {
        role: "model",
        parts: [
          ...(message.content ? [{ text: message.content }] : []),
          ...(message.toolCalls ?? []).map((call) => ({
            functionCall: { id: call.id, name: call.name, args: call.input as Record<string, unknown> },
          })),
        ],
      };
    case "tool":
      return {
        role: "user",
        parts: message.results.map((result) => ({
          functionResponse: {
            id: result.callId,
            name: toolNames.get(result.callId) ?? "unknown",
            response: result.isError ? { error: result.content } : { output: result.content },
          },
        })),
      };
  }
}

function toToolCalls(response: GenerateContentResponse): ToolCall[] {
  // the gemini api may leave the id out, and our loop needs one to match results with calls
  return (response.functionCalls ?? []).map((call) => ({
    id: call.id ?? randomUUID(),
    name: call.name ?? "",
    input: call.args ?? {},
  }));
}

// gemini caches repeated prompt prefixes by itself, so there is no cache flag and no cache write cost
export function createGoogleProvider(apiKey: string): LlmProvider {
  const client = new GoogleGenAI({
    apiKey,
    // attempts counts the first try too
    httpOptions: { timeout: REQUEST_TIMEOUT_MS, retryOptions: { attempts: MAX_RETRIES + 1 } },
  });

  return {
    name: "google",

    async complete(request: CompletionRequest): Promise<CompletionResult> {
      const startedAt = performance.now();
      const response = await client.models.generateContent({
        model: request.model,
        contents: toContents(request.messages),
        config: {
          // per request options may replace the client ones, so the retry is repeated here
          httpOptions: {
            timeout: request.timeoutMs ?? REQUEST_TIMEOUT_MS,
            retryOptions: { attempts: MAX_RETRIES + 1 },
          },
          systemInstruction: request.system,
          maxOutputTokens: request.maxTokens ?? DEFAULT_MAX_TOKENS,
          ...(request.tools && {
            tools: [
              {
                functionDeclarations: request.tools.map((tool) => ({
                  name: tool.name,
                  description: tool.description,
                  parametersJsonSchema: z.toJSONSchema(tool.inputSchema, { reused: "inline" }),
                })),
              },
            ],
          }),
          ...(request.outputSchema && {
            responseMimeType: "application/json",
            responseJsonSchema: z.toJSONSchema(request.outputSchema, { reused: "inline" }),
          }),
        },
      });
      const latencyMs = Math.round(performance.now() - startedAt);

      const usage = response.usageMetadata;
      const promptTokens = usage?.promptTokenCount ?? 0;
      const cachedTokens = usage?.cachedContentTokenCount ?? 0;

      const toolCalls = toToolCalls(response);
      return {
        // the text getter is only read when there is text, it warns about function call parts otherwise
        text: toolCalls.length > 0 ? "" : (response.text ?? ""),
        // gemini ends a turn with tool calls as a normal stop
        stopReason: toolCalls.length > 0 ? "tool_use" : toStopReason(response),
        toolCalls,
        // the turn keeps its thought signatures, and gemini 3 rejects a tool loop without them
        providerData: response.candidates?.[0]?.content,
        // prompt count includes the cached part, so it is taken out to match how anthropic reports input
        inputTokens: promptTokens - cachedTokens,
        // thinking tokens are billed as output
        outputTokens: (usage?.candidatesTokenCount ?? 0) + (usage?.thoughtsTokenCount ?? 0),
        cacheReadTokens: cachedTokens,
        cacheWriteTokens: 0,
        latencyMs,
      };
    },
  };
}
