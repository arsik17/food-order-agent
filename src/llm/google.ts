import { FinishReason, type GenerateContentResponse, GoogleGenAI } from "@google/genai";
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
      if (request.tools) {
        throw new Error("tools are not supported by the gemini adapter yet");
      }
      const startedAt = performance.now();
      const response = await client.models.generateContent({
        model: request.model,
        contents: request.messages.map((message) => ({
          role: message.role === "assistant" ? "model" : "user",
          parts: [{ text: plainText(message) }],
        })),
        config: {
          systemInstruction: request.system,
          maxOutputTokens: request.maxTokens ?? DEFAULT_MAX_TOKENS,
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

      return {
        text: response.text ?? "",
        stopReason: toStopReason(response),
        toolCalls: [],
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
