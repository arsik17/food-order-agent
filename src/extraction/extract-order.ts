import { z } from "zod";
import { cleanText } from "../clean-text.ts";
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

  const extraction = cleanFreeText(parsed.data);
  if (!extraction) {
    return { ok: false, error: "a free text field is empty or too long after cleaning", call };
  }
  return { ok: true, extraction, call };
}

// the schema closes dishes and districts with lists of values; these fields are the free text left.
// one that is empty or too long fails the whole answer: dropping only an allergy would forget it
const MAX_FREE_TEXT_LENGTH = 100;

function cleanFreeText(extraction: Extraction): Extraction | null {
  const cleanList = (values: string[]) => {
    const cleaned = values.map(cleanText);
    return cleaned.every((value) => value.length > 0 && value.length <= MAX_FREE_TEXT_LENGTH) ? cleaned : null;
  };
  let result: Extraction = extraction;
  if ("other_allergies" in result) {
    const otherAllergies = cleanList(result.other_allergies);
    if (!otherAllergies) return null;
    result = { ...result, other_allergies: otherAllergies };
  }
  if (result.status === "not_in_menu") {
    const absentItems = cleanList(result.absent_items);
    if (!absentItems) return null;
    result = { ...result, absent_items: absentItems };
  }
  // the address gets its own length and link check in the service, which can ask for it again
  if (result.status === "address") {
    const address = cleanText(result.address);
    if (!address) return null;
    result = { ...result, address };
  }
  return result;
}
