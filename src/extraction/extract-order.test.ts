import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { menuSchema } from "../domain/menu.ts";
import type { CompletionRequest, CompletionResult, LlmProvider } from "../llm/types.ts";
import { extractOrder } from "./extract-order.ts";

const menu = menuSchema.parse(JSON.parse(readFileSync("data/menu.json", "utf8"))).items;

// answers with a fixed text, so the parsing and checks are tested without a model
function provider(text: string, stopReason: CompletionResult["stopReason"] = "end") {
  const requests: CompletionRequest[] = [];
  const fake: LlmProvider = {
    name: "anthropic",
    complete: async (request) => {
      requests.push(request);
      return {
        text,
        stopReason,
        toolCalls: [],
        inputTokens: 10,
        outputTokens: 5,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        latencyMs: 1,
      };
    },
  };
  return Object.assign(fake, { requests });
}

const plov = JSON.stringify({
  status: "order",
  items: [{ menu_item_id: "plov", quantity: 1, removed_ingredients: [] }],
  allergies: [],
  other_allergies: [],
  has_question: false,
});

describe("extractOrder", () => {
  test("returns the parsed request and the call for the log", async () => {
    const outcome = await extractOrder(provider(plov), "claude-haiku-5-5", {
      menu,
      districts: ["Медеуский"],
      message: "плов",
    });
    assert.ok(outcome.ok);
    assert.equal(outcome.extraction.status, "order");
    assert.equal(outcome.call.inputTokens, 10);
  });

  test("reports a model that stopped early, keeping the paid call", async () => {
    const outcome = await extractOrder(provider(plov, "max_tokens"), "claude-haiku-5-5", {
      menu,
      districts: ["Медеуский"],
      message: "плов",
    });
    assert.ok(!outcome.ok);
    assert.match(outcome.error, /max_tokens/);
    assert.equal(outcome.call.outputTokens, 5);
  });

  test("reports a refusal", async () => {
    const outcome = await extractOrder(provider("", "refusal"), "claude-haiku-5-5", {
      menu,
      districts: ["Медеуский"],
      message: "плов",
    });
    assert.ok(!outcome.ok);
    assert.match(outcome.error, /refusal/);
  });

  test("reports an answer that is not json", async () => {
    const outcome = await extractOrder(provider("плов, 1 шт"), "claude-haiku-5-5", {
      menu,
      districts: ["Медеуский"],
      message: "плов",
    });
    assert.ok(!outcome.ok);
    assert.match(outcome.error, /not valid json/);
  });

  test("rejects a dish that is not on the menu, even if the provider let it through", async () => {
    const invented = JSON.stringify({
      status: "order",
      items: [{ menu_item_id: "shawarma", quantity: 1, removed_ingredients: [] }],
      allergies: [],
      other_allergies: [],
      has_question: false,
    });
    const outcome = await extractOrder(provider(invented), "claude-haiku-5-5", {
      menu,
      districts: ["Медеуский"],
      message: "шаурму",
    });
    assert.ok(!outcome.ok);
  });

  test("rejects a quantity of zero", async () => {
    const zero = JSON.stringify({
      status: "order",
      items: [{ menu_item_id: "plov", quantity: 0, removed_ingredients: [] }],
      allergies: [],
      other_allergies: [],
      has_question: false,
    });
    const outcome = await extractOrder(provider(zero), "claude-haiku-5-5", {
      menu,
      districts: ["Медеуский"],
      message: "плов",
    });
    assert.ok(!outcome.ok);
  });

  test("puts the whole menu into the system prompt and asks for the schema", async () => {
    const fake = provider(plov);
    await extractOrder(fake, "claude-haiku-5-5", { menu, districts: ["Медеуский"], message: "плов" });
    const [request] = fake.requests;
    assert.ok(request?.system.includes("plov | Плов"));
    assert.ok(request?.outputSchema);
  });

  test("sends found dishes with the message and keeps them out of the system prompt", async () => {
    const fake = provider(plov);
    const found = menu.filter((item) => item.id === "plov");
    await extractOrder(fake, "claude-haiku-5-5", {
      menu,
      districts: ["Медеуский"],
      message: "плов",
      foundDishes: found,
    });
    const [request] = fake.requests;
    const first = request?.messages[0];
    const content = first?.role === "user" ? first.content : "";
    assert.ok(content.includes("plov | Плов"));
    assert.ok(!request?.system.includes("plov | Плов"));
  });

  test("still accepts a dish of the whole menu that the search did not show", async () => {
    // the schema comes from the whole menu, so it stays the same for every message and the prompt cache works
    const cola = JSON.stringify({
      status: "order",
      items: [{ menu_item_id: "drink_cola", quantity: 1, removed_ingredients: [] }],
      allergies: [],
      other_allergies: [],
      has_question: false,
    });
    const found = menu.filter((item) => item.id === "plov");
    const outcome = await extractOrder(provider(cola), "claude-haiku-5-5", {
      menu,
      districts: ["Медеуский"],
      message: "колу",
      foundDishes: found,
    });
    assert.ok(outcome.ok);
  });

  test("cleans invisible characters out of the free text fields", async () => {
    const answer = JSON.stringify({
      status: "address",
      address: "Абая\u200b 10\u202e",
      district: "Медеуский",
      has_question: false,
    });
    const outcome = await extractOrder(provider(answer), "claude-haiku-5-5", {
      menu,
      districts: ["Медеуский"],
      message: "x",
    });
    assert.ok(outcome.ok && outcome.extraction.status === "address");
    assert.equal(outcome.ok && outcome.extraction.status === "address" && outcome.extraction.address, "Абая 10");
  });

  test("fails the whole answer when an allergy is too long, instead of forgetting it", async () => {
    const answer = JSON.stringify({
      status: "order",
      items: [{ menu_item_id: "plov", quantity: 1, removed_ingredients: [] }],
      allergies: [],
      other_allergies: ["к".repeat(150)],
      has_question: false,
    });
    const outcome = await extractOrder(provider(answer), "claude-haiku-5-5", {
      menu,
      districts: ["Медеуский"],
      message: "x",
    });
    assert.equal(outcome.ok, false);
  });
});
