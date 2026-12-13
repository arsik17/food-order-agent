import { z } from "zod";
import type { MenuItem } from "../domain/menu.ts";
import { costUsd, type ModelId, type ProviderName } from "../llm/models.ts";
import type { LlmProvider } from "../llm/types.ts";
import { PROMPT_VERSION, buildSystemPrompt } from "./prompt.ts";
import { buildExtractionSchema, type Extraction } from "./schema.ts";

export type LlmCall = {
  provider: ProviderName;
  model: ModelId;
  promptVersion: string;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
  costUsd: number;
  response: string;
};

// a bad answer is still a paid call, so it comes back with its numbers instead of being thrown
export type ExtractionOutcome =
  | { ok: true; extraction: Extraction; call: LlmCall }
  | { ok: false; error: string; call: LlmCall };

export async function extractOrder(
  provider: LlmProvider,
  model: ModelId,
  menu: MenuItem[],
  message: string,
): Promise<ExtractionOutcome> {
  const schema = buildExtractionSchema(menu.map((item) => item.id));

  const result = await provider.complete({
    model,
    system: buildSystemPrompt(menu),
    messages: [{ role: "user", content: message }],
    outputSchema: schema,
  });

  const call: LlmCall = {
    provider: provider.name,
    model,
    promptVersion: PROMPT_VERSION,
    inputTokens: result.inputTokens,
    outputTokens: result.outputTokens,
    latencyMs: result.latencyMs,
    costUsd: costUsd(model, result.inputTokens, result.outputTokens),
    response: result.text,
  };

  if (result.stopReason !== "end") {
    return { ok: false, error: `model stopped with ${result.stopReason}`, call };
  }

  let json: unknown;
  try {
    json = JSON.parse(result.text);
  } catch {
    return { ok: false, error: "response is not valid json", call };
  }

  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    return { ok: false, error: z.prettifyError(parsed.error), call };
  }

  return { ok: true, extraction: parsed.data, call };
}
