import { z } from "zod";
import type { DialogMessage } from "../domain/dialog.ts";
import type { MenuItem } from "../domain/menu.ts";
import { failedLlmCall, LlmCallError, toLlmCall } from "../llm/call.ts";
import type { ModelId } from "../llm/models.ts";
import type { CompletionResult, LlmCall, LlmProvider } from "../llm/types.ts";
import { buildSystemPrompt, buildUserContent, PROMPT_VERSION } from "./prompt.ts";
import { buildExtractionSchema, type Extraction } from "./schema.ts";

// a bad answer is still a paid call, so it comes back with its numbers instead of being thrown
export type ExtractionOutcome =
  { ok: true; extraction: Extraction; call: LlmCall } | { ok: false; error: string; call: LlmCall };

export type ExtractionRequest = {
  // the whole menu: every dish id in it is a valid answer
  menu: MenuItem[];
  message: string;
  history?: DialogMessage[];
  // for a large menu: only these dishes are shown to the model, sent with the message
  foundDishes?: MenuItem[];
  // the restaurant's delivery zones, the only districts an address can get
  districts: string[];
};

// a long order is a few hundred tokens of json. the cap keeps a message that asks for a long text cheap
const MAX_EXTRACTION_TOKENS = 2000;

export async function extractOrder(
  provider: LlmProvider,
  model: ModelId,
  request: ExtractionRequest,
): Promise<ExtractionOutcome> {
  const { menu, message, history = [], foundDishes, districts } = request;
  // built from the whole menu even when only found dishes are shown: the schema is part of the cached prompt,
  // so a schema that changed with every search would turn the cache off
  const schema = buildExtractionSchema(
    menu.map((item) => item.id),
    districts,
  );

  const startedAt = performance.now();
  let result: CompletionResult;
  try {
    result = await provider.complete({
      model,
      system: foundDishes ? buildSystemPrompt(menu, "message") : buildSystemPrompt(menu, "system"),
      // history goes inside one user turn instead of alternating roles: the bot's replies are plain text,
      // while this model only answers with json, and some providers require strict role order
      messages: [{ role: "user", content: buildUserContent(history, message, foundDishes ?? null) }],
      outputSchema: schema,
      maxTokens: MAX_EXTRACTION_TOKENS,
    });
  } catch (error) {
    const latencyMs = Math.round(performance.now() - startedAt);
    throw new LlmCallError(error, [failedLlmCall(provider, model, PROMPT_VERSION, latencyMs)]);
  }

  const call = toLlmCall(provider, model, PROMPT_VERSION, result);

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
