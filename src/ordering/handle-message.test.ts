import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { menuSchema } from "../domain/menu.ts";
import type { CompletionResult, LlmProvider } from "../llm/types.ts";
import { handleMessage } from "./handle-message.ts";
import type { LlmCallLog, NewOrder, OrderStore } from "./store.ts";

const menu = menuSchema.parse(JSON.parse(readFileSync("evals/menu.small.json", "utf8"))).items;

// the provider answers with fixed text, so no model is called
function fakeProvider(text: string, stopReason: CompletionResult["stopReason"] = "end"): LlmProvider {
  return {
    name: "anthropic",
    complete: async () => ({ text, stopReason, inputTokens: 100, outputTokens: 20, latencyMs: 5 }),
  };
}

function fakeStore(options: { failSave?: boolean } = {}) {
  const saved: NewOrder[] = [];
  const logs: LlmCallLog[] = [];
  const store: OrderStore = {
    loadMenu: async () => menu,
    findOrCreateCustomer: async () => ({ id: "customer-1", allergies: [] }),
    saveMessage: async () => {},
    loadRecentMessages: async () => [],
    resolvePendingOrder: async () => null,
    saveOrder: async (order) => {
      if (options.failSave) {
        throw new Error("db is down");
      }
      saved.push(order);
      return "order-1";
    },
    logLlmCall: async (log) => {
      logs.push(log);
    },
  };
  return { store, saved, logs };
}

const message = { restaurantId: "demo-almaty", chatId: 42, text: "две маргариты" };

describe("handleMessage", () => {
  test("saves an order and links the call to it", async () => {
    const { store, saved, logs } = fakeStore();
    const reply = JSON.stringify({
      status: "order",
      items: [{ menu_item_id: "pizza_margherita", quantity: 2, removed_ingredients: [] }],
      allergies: [],
      other_allergies: [],
    });

    const result = await handleMessage({ store, provider: fakeProvider(reply), model: "claude-haiku-5-5" }, message);

    assert.equal(result.ok && result.orderId, "order-1");
    assert.equal(saved.length, 1);
    assert.equal(saved[0]?.rawMessage, "две маргариты");
    assert.equal(logs[0]?.orderId, "order-1");
    assert.equal(logs[0]?.error, null);
  });

  test("saves nothing for a clarify but still logs the call", async () => {
    const { store, saved, logs } = fakeStore();
    const reply = JSON.stringify({
      status: "ambiguous",
      candidates: ["pizza_chicken_bbq", "pizza_pesto_chicken"],
      allergies: [],
      other_allergies: [],
    });

    const result = await handleMessage({ store, provider: fakeProvider(reply), model: "claude-haiku-5-5" }, message);

    assert.equal(result.ok && result.decision.status, "clarify");
    assert.equal(saved.length, 0);
    assert.equal(logs.length, 1);
    assert.equal(logs[0]?.orderId, null);
  });

  test("logs a broken answer as an error", async () => {
    const { store, logs } = fakeStore();
    const provider = fakeProvider('{"status":"ord', "max_tokens");

    const result = await handleMessage({ store, provider, model: "claude-haiku-5-5" }, message);

    assert.equal(result.ok, false);
    assert.equal(logs[0]?.error, "model stopped with max_tokens");
  });

  test("logs the call even when saving the order fails", async () => {
    const { store, logs } = fakeStore({ failSave: true });
    const reply = JSON.stringify({
      status: "order",
      items: [{ menu_item_id: "plov", quantity: 1, removed_ingredients: [] }],
      allergies: [],
      other_allergies: [],
    });

    await assert.rejects(
      handleMessage({ store, provider: fakeProvider(reply), model: "claude-haiku-5-5" }, message),
      /db is down/,
    );
    assert.equal(logs.length, 1);
  });
});
