import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import type { DialogMessage } from "../domain/dialog.ts";
import { menuSchema } from "../domain/menu.ts";
import type { Delivery } from "../domain/restaurant.ts";
import { restaurantInfoSchema } from "../domain/restaurant.ts";
import type { Embedder } from "../llm/embeddings.ts";
import type { CompletionRequest, CompletionResult, LlmProvider } from "../llm/types.ts";
import { loadMenuEmbeddings } from "../retrieval/menu-embeddings.ts";
import { createMemoryIndex } from "../retrieval/menu-search.ts";
import { handleMessage, MAX_MESSAGE_LENGTH, UnknownRestaurantError } from "./handle-message.ts";
import {
  ADDRESS_REFUSED_REPLY,
  NO_PENDING_ORDER_REPLY,
  PAUSED_REPLY,
  QUESTION_FAILED_REPLY,
  TOO_MANY_MESSAGES_REPLY,
  TOO_MANY_TODAY_REPLY,
} from "./reply.ts";
import type { HistoryQuery, LlmCallLog, NewOrder, OrderStore, PendingOrder } from "./store.ts";

const menu = menuSchema.parse(JSON.parse(readFileSync("data/menu.json", "utf8"))).items;
const largeMenu = menuSchema.parse(JSON.parse(readFileSync("data/menu.large.json", "utf8"))).items;
const largeEmbeddings = loadMenuEmbeddings("data/menu.large.embeddings.json", largeMenu);
const restaurant = restaurantInfoSchema.parse(JSON.parse(readFileSync("data/restaurant.json", "utf8")));
const delivery: Delivery = { address: "Абая 10", district: "Медеуский", fee: 500, minutes: 45 };

// the provider answers with fixed text, so no model is called. requests are kept to check what the model was sent
function fakeProvider(text: string, stopReason: CompletionResult["stopReason"] = "end") {
  const requests: CompletionRequest[] = [];
  const provider: LlmProvider = {
    name: "anthropic",
    complete: async (request) => {
      requests.push(request);
      return {
        text,
        stopReason,
        inputTokens: 100,
        outputTokens: 20,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        latencyMs: 5,
        toolCalls: [],
      };
    },
  };
  return Object.assign(provider, { requests });
}

function fakeStore(
  options: {
    failSave?: boolean;
    history?: DialogMessage[];
    pendingOrderId?: string;
    confirmedAt?: Date;
    menu?: typeof menu;
    unavailable?: string[];
    recentMessages?: number;
    messagesToday?: number;
    spentUsd?: number;
    restaurant?: typeof restaurant;
    // the order waiting for a "yes". left out, a test with pendingOrderId gets one that already has an address
    pending?: PendingOrder | null;
  } = {},
) {
  const saved: NewOrder[] = [];
  const logs: LlmCallLog[] = [];
  const messages: DialogMessage[] = [];
  const resolved: string[] = [];
  const historyQueries: HistoryQuery[] = [];
  const deliveries: Delivery[] = [];
  const store: OrderStore = {
    loadMenu: async (restaurantId) => (restaurantId === "demo-almaty" ? (options.menu ?? menu) : []),
    // open all day unless a test asks for real hours, so the tests do not depend on when they run
    loadRestaurantInfo: async () =>
      options.restaurant ?? { ...restaurant, opens_at: "00:00", closes_at: "00:00", min_order: 0 },
    latestOrder: async () => null,
    findOrCreateCustomer: async () => ({ id: "customer-1", allergies: [] }),
    saveMessage: async (_scope, message) => {
      messages.push(message);
    },
    loadRecentMessages: async (_scope, query) => {
      historyQueries.push(query);
      return options.history ?? [];
    },
    lastConfirmedAt: async () => options.confirmedAt ?? null,
    // the last minute and the last day are told apart by how far back the count starts
    countCustomerMessages: async (_scope, since) =>
      Date.now() - since.getTime() > 120_000 ? (options.messagesToday ?? 0) : (options.recentMessages ?? 0),
    costSince: async () => options.spentUsd ?? 0,
    confirmPendingOrder: async () => {
      if (!options.pendingOrderId) {
        return null;
      }
      resolved.push(options.unavailable?.length ? "cancelled" : "confirmed");
      return { id: options.pendingOrderId, unavailable: options.unavailable ?? [] };
    },
    loadPendingOrder: async () =>
      options.pending !== undefined ? options.pending : options.pendingOrderId ? { items: [], delivery } : null,
    setPendingDelivery: async (_scope, _since, given) => {
      deliveries.push(given);
      return Boolean(options.pending);
    },
    cancelPendingOrder: async () => {
      if (!options.pendingOrderId) {
        return null;
      }
      resolved.push("cancelled");
      return options.pendingOrderId;
    },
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
  return { store, saved, logs, messages, resolved, historyQueries, deliveries };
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
      has_question: false,
    });

    const result = await handleMessage({ store, provider: fakeProvider(reply), model: "claude-haiku-5-5" }, message);

    assert.equal(result.ok && result.orderId, "order-1");
    assert.equal(saved.length, 1);
    assert.equal(saved[0]?.rawMessage, "две маргариты");
    assert.equal(logs[0]?.orderId, "order-1");
    assert.equal(logs[0]?.error, null);
    assert.equal(logs[0]?.customerId, "customer-1");
  });

  test("says what changed in the order shown before", async () => {
    const pending = {
      items: [{ menu_item_id: "pizza_margherita", quantity: 2, removed_ingredients: [] }],
      delivery: null,
    };
    const { store } = fakeStore({
      pending,
      history: [{ role: "bot", text: "Если у кого-то есть аллергия, напишите, я проверю блюда." }],
    });
    const reply = JSON.stringify({
      status: "order",
      items: [{ menu_item_id: "pizza_margherita", quantity: 2, removed_ingredients: ["базилик"] }],
      allergies: [],
      other_allergies: [],
      has_question: false,
    });

    const result = await handleMessage({ store, provider: fakeProvider(reply), model: "claude-haiku-5-5" }, message);

    assert.ok(result.reply.startsWith("Убрал из «Маргарита»: базилик.\n\nВаш заказ:"), result.reply);
  });

  test("saves nothing for a clarify but still logs the call", async () => {
    const { store, saved, logs } = fakeStore();
    const reply = JSON.stringify({
      status: "ambiguous",
      candidates: ["pizza_chicken_bbq", "pizza_pesto_chicken"],
      allergies: [],
      other_allergies: [],
      has_question: false,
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
      has_question: false,
    });

    await assert.rejects(
      handleMessage({ store, provider: fakeProvider(reply), model: "claude-haiku-5-5" }, message),
      /db is down/,
    );
    assert.equal(logs.length, 1);
  });

  test("sends the history to the model and saves both sides of the dialog", async () => {
    const history: DialogMessage[] = [
      { role: "customer", text: "две пиццы с курицей" },
      { role: "bot", text: "Уточните, пожалуйста, какое блюдо: Барбекю с курицей или Песто с курицей?" },
    ];
    const { store, messages } = fakeStore({ history });
    const provider = fakeProvider(
      JSON.stringify({
        status: "order",
        items: [{ menu_item_id: "pizza_chicken_bbq", quantity: 2, removed_ingredients: [] }],
        allergies: [],
        other_allergies: [],
        has_question: false,
      }),
    );

    const result = await handleMessage({ store, provider, model: "claude-haiku-5-5" }, { ...message, text: "барбекю" });

    const first = provider.requests[0]?.messages[0];
    const sent = first?.role === "user" ? first.content : "";
    assert.match(sent, /две пиццы с курицей/);
    assert.match(sent, /барбекю$/);
    assert.deepEqual(messages, [
      { role: "customer", text: "барбекю" },
      { role: "bot", text: result.reply },
    ]);
  });

  test("does not confirm an order whose dish ran out, and says which one", async () => {
    const { store, resolved, messages } = fakeStore({ pendingOrderId: "order-7", unavailable: ["Плов"] });

    const result = await handleMessage(
      {
        store,
        provider: fakeProvider(JSON.stringify({ status: "confirm", has_question: true })),
        model: "claude-haiku-5-5",
      },
      { ...message, text: "да, а сколько ждать?" },
    );

    assert.deepEqual(resolved, ["cancelled"]);
    assert.match(result.reply, /нет в наличии: «Плов»/);
    assert.doesNotMatch(result.reply, /подтвержден\./);
    assert.equal(messages.at(-1)?.text, result.reply);
  });

  test("confirms the pending order", async () => {
    const { store, resolved } = fakeStore({ pendingOrderId: "order-7" });

    const result = await handleMessage(
      {
        store,
        provider: fakeProvider(JSON.stringify({ status: "confirm", has_question: false })),
        model: "claude-haiku-5-5",
      },
      { ...message, text: "да" },
    );

    assert.deepEqual(resolved, ["confirmed"]);
    assert.equal(result.ok && result.orderId, "order-7");
    assert.equal(result.reply, "Спасибо, заказ подтвержден. Привезем примерно через 45 минут.");
  });

  test("cancels the pending order when it has to ask again", async () => {
    const { store, resolved } = fakeStore({ pendingOrderId: "order-7" });
    const reply = JSON.stringify({
      status: "order",
      items: [{ menu_item_id: "drink_ayran", quantity: 1, removed_ingredients: [] }],
      allergies: ["milk"],
      other_allergies: [],
      has_question: false,
    });

    const result = await handleMessage(
      { store, provider: fakeProvider(reply), model: "claude-haiku-5-5" },
      { ...message, text: "у меня аллергия на молоко" },
    );

    assert.equal(result.ok && result.decision.status, "clarify");
    assert.deepEqual(resolved, ["cancelled"]);
  });

  test("keeps the confirmation when the answer to the question fails", async (t) => {
    const logged = t.mock.method(console, "error", () => {});
    const { store, resolved, messages } = fakeStore({ pendingOrderId: "order-7" });
    let callCount = 0;
    const provider: LlmProvider = {
      name: "anthropic",
      complete: async () => {
        callCount++;
        if (callCount > 1) {
          throw new Error("timeout");
        }
        return {
          text: JSON.stringify({ status: "confirm", has_question: true }),
          stopReason: "end",
          toolCalls: [],
          inputTokens: 100,
          outputTokens: 10,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          latencyMs: 5,
        };
      },
    };

    const result = await handleMessage(
      { store, provider, model: "claude-haiku-5-5" },
      { ...message, text: "да, а сколько ждать?" },
    );

    assert.deepEqual(resolved, ["confirmed"]);
    assert.equal(result.ok, true);
    assert.equal(
      result.reply,
      `Спасибо, заказ подтвержден. Привезем примерно через 45 минут.\n\n${QUESTION_FAILED_REPLY}`,
    );
    assert.equal(messages.at(-1)?.text, result.reply);
    assert.equal(logged.mock.callCount(), 1);
  });

  test("confirms first and then answers the question in the same reply", async () => {
    const { store, resolved, logs } = fakeStore({ pendingOrderId: "order-7" });
    const answers: Partial<CompletionResult>[] = [
      { text: JSON.stringify({ status: "confirm", has_question: true }) },
      { text: "Около 40 минут." },
    ];
    let callCount = 0;
    const provider: LlmProvider = {
      name: "anthropic",
      complete: async () => ({
        text: "",
        stopReason: "end",
        toolCalls: [],
        inputTokens: 100,
        outputTokens: 10,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        latencyMs: 5,
        ...answers[callCount++],
      }),
    };

    const result = await handleMessage(
      { store, provider, model: "claude-haiku-5-5" },
      { ...message, text: "да, а сколько ждать доставку?" },
    );

    assert.deepEqual(resolved, ["confirmed"]);
    assert.equal(result.reply, "Спасибо, заказ подтвержден. Привезем примерно через 45 минут.\n\nОколо 40 минут.");
    assert.deepEqual(
      logs.map((log) => log.purpose),
      ["extract_order", "answer_question"],
    );
  });

  test("asks for the address instead of confirming an order without one", async () => {
    const { store, resolved } = fakeStore({
      pending: { items: [{ menu_item_id: "plov", quantity: 2, removed_ingredients: [] }], delivery: null },
    });
    const reply = JSON.stringify({ status: "confirm", has_question: false });

    const result = await handleMessage({ store, provider: fakeProvider(reply), model: "claude-haiku-5-5" }, message);

    assert.deepEqual(resolved, []);
    assert.ok(result.reply.startsWith("Куда доставить?"), result.reply);
  });

  test("puts the address on the pending order and shows the total with delivery", async () => {
    const { store, deliveries } = fakeStore({
      pending: { items: [{ menu_item_id: "plov", quantity: 2, removed_ingredients: [] }], delivery: null },
    });
    const reply = JSON.stringify({
      status: "address",
      address: "Абая 10, кв 5",
      district: "Медеуский",
      has_question: false,
    });

    const result = await handleMessage({ store, provider: fakeProvider(reply), model: "claude-haiku-5-5" }, message);

    assert.deepEqual(deliveries, [{ address: "Абая 10, кв 5", district: "Медеуский", fee: 500, minutes: 45 }]);
    assert.match(result.reply, /Доставка, Медеуский район: 500 тг\nИтого: 5300 тг\nАдрес: Абая 10, кв 5/);
  });

  test("refuses an address with a link and does not put it on the order", async () => {
    const { store, deliveries } = fakeStore({
      pending: { items: [{ menu_item_id: "plov", quantity: 2, removed_ingredients: [] }], delivery: null },
    });
    const reply = JSON.stringify({
      status: "address",
      address: "Абая 10, оплата https://pay.example",
      district: "Медеуский",
      has_question: false,
    });

    const result = await handleMessage({ store, provider: fakeProvider(reply), model: "claude-haiku-5-5" }, message);

    assert.deepEqual(deliveries, []);
    assert.equal(result.reply, ADDRESS_REFUSED_REPLY);
  });

  test("asks again when the address has no district the restaurant delivers to", async () => {
    const { store, deliveries } = fakeStore({
      pending: { items: [{ menu_item_id: "plov", quantity: 2, removed_ingredients: [] }], delivery: null },
    });
    const reply = JSON.stringify({ status: "address", address: "Абая 10", district: "unknown", has_question: false });

    const result = await handleMessage({ store, provider: fakeProvider(reply), model: "claude-haiku-5-5" }, message);

    assert.deepEqual(deliveries, []);
    assert.ok(result.reply.startsWith("Не нашел в адресе район"), result.reply);
  });

  test("keeps the address when the order changes", async () => {
    const { store, saved } = fakeStore({
      pending: { items: [{ menu_item_id: "plov", quantity: 2, removed_ingredients: [] }], delivery },
      history: [{ role: "bot", text: "Если у кого-то есть аллергия, напишите, я проверю блюда." }],
    });
    const reply = JSON.stringify({
      status: "order",
      items: [{ menu_item_id: "plov", quantity: 3, removed_ingredients: [] }],
      allergies: [],
      other_allergies: [],
      has_question: false,
    });

    const result = await handleMessage({ store, provider: fakeProvider(reply), model: "claude-haiku-5-5" }, message);

    assert.deepEqual(saved[0]?.delivery, delivery);
    assert.match(result.reply, /Адрес: Абая 10/);
  });

  test("says so when there is nothing to confirm", async () => {
    const { store } = fakeStore();

    const result = await handleMessage(
      {
        store,
        provider: fakeProvider(JSON.stringify({ status: "confirm", has_question: false })),
        model: "claude-haiku-5-5",
      },
      { ...message, text: "да" },
    );

    assert.equal(result.reply, NO_PENDING_ORDER_REPLY);
  });

  test("asks the fallback model when the main provider fails", async (t) => {
    const logged = t.mock.method(console, "error", () => {});
    const { store, saved, logs } = fakeStore();
    const down: LlmProvider = {
      name: "anthropic",
      complete: async () => {
        throw new Error("timeout");
      },
    };
    const reply = JSON.stringify({
      status: "order",
      items: [{ menu_item_id: "plov", quantity: 1, removed_ingredients: [] }],
      allergies: [],
      other_allergies: [],
      has_question: false,
    });

    const result = await handleMessage(
      {
        store,
        provider: down,
        model: "claude-haiku-5-5",
        fallback: { provider: fakeProvider(reply), model: "gemini-3.5-flash-lite" },
      },
      message,
    );

    assert.equal(result.ok, true);
    assert.equal(saved.length, 1);
    assert.equal(logged.mock.callCount(), 1);
    // the failed attempt is logged too, so its time shows up and it is not invisible to the budget
    assert.equal(logs[0]?.error, "timeout");
    assert.equal(logs[0]?.call.model, "claude-haiku-5-5");
    assert.equal(logs[1]?.call.model, "gemini-3.5-flash-lite");
  });

  test("asks the fallback model when the main provider fails in the middle of an answer", async (t) => {
    const logged = t.mock.method(console, "error", () => {});
    const { store, messages } = fakeStore();
    let callCount = 0;
    // the order step works, then the provider goes down before the agent answers
    const flaky: LlmProvider = {
      name: "anthropic",
      complete: async () => {
        callCount++;
        if (callCount > 1) {
          throw new Error("timeout");
        }
        return {
          text: JSON.stringify({ status: "question" }),
          stopReason: "end",
          inputTokens: 100,
          outputTokens: 20,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          latencyMs: 5,
          toolCalls: [],
        };
      },
    };

    const result = await handleMessage(
      {
        store,
        provider: flaky,
        model: "claude-haiku-5-5",
        fallback: { provider: fakeProvider("Работаем с 10:00 до 23:00."), model: "gemini-3.5-flash-lite" },
      },
      { ...message, text: "до скольки работаете?" },
    );

    assert.equal(result.reply, "Работаем с 10:00 до 23:00.");
    assert.equal(messages.at(-1)?.text, "Работаем с 10:00 до 23:00.");
    assert.equal(logged.mock.callCount(), 1);
  });

  test("starts the history after the last confirmed order", async () => {
    const confirmedAt = new Date(Date.now() - 5 * 60 * 1000);
    const { store, historyQueries } = fakeStore({ confirmedAt });

    await handleMessage(
      { store, provider: fakeProvider(JSON.stringify({ status: "not_order" })), model: "claude-haiku-5-5" },
      message,
    );

    assert.equal(historyQueries[0]?.since.getTime(), confirmedAt.getTime());
  });

  test("keeps the time window when the last confirmed order is older", async () => {
    const confirmedAt = new Date(Date.now() - 3 * 60 * 60 * 1000);
    const { store, historyQueries } = fakeStore({ confirmedAt });
    const startedAt = Date.now();

    await handleMessage(
      { store, provider: fakeProvider(JSON.stringify({ status: "not_order" })), model: "claude-haiku-5-5" },
      message,
    );

    // the window is counted from the moment the message came, so the time the test takes does not matter
    const since = historyQueries[0]?.since.getTime() ?? 0;
    assert.ok(since > confirmedAt.getTime());
    assert.ok(since >= startedAt - 30 * 60 * 1000);
  });

  test("sends only the found dishes of a large menu and logs the search", async () => {
    const { store, logs } = fakeStore({ menu: largeMenu });
    const provider = fakeProvider(JSON.stringify({ status: "not_order" }));
    // the vector of plov itself, so plov and the dishes close to it are found
    const embedder: Embedder = {
      provider: "openai",
      model: "text-embedding-3-large",
      embed: async () => ({
        vectors: [largeEmbeddings.vectors.big_hot_plov ?? []],
        tokens: 3,
        latencyMs: 1,
        costUsd: 0,
      }),
    };

    await handleMessage(
      {
        store,
        provider,
        model: "claude-haiku-5-5",
        menuSearch: { embedder, index: createMemoryIndex(largeMenu, largeEmbeddings), k: 5, perPart: 3 },
      },
      { ...message, text: "плов" },
    );

    const [request] = provider.requests;
    const first = request?.messages[0];
    const content = first?.role === "user" ? first.content : "";
    assert.ok(content.includes("big_hot_plov | Плов"));
    assert.ok(!request?.system.includes("big_hot_plov"));
    assert.equal(content.split("\n").filter((line) => line.startsWith("big_")).length, 5);
    assert.equal(logs[0]?.purpose, "search_menu");
  });

  test("sends the whole menu when the search fails", async (t) => {
    const logged = t.mock.method(console, "error", () => {});
    const { store } = fakeStore({ menu: largeMenu });
    const provider = fakeProvider(JSON.stringify({ status: "not_order" }));
    const embedder: Embedder = {
      provider: "openai",
      model: "text-embedding-3-large",
      embed: async () => {
        throw new Error("timeout");
      },
    };

    await handleMessage(
      {
        store,
        provider,
        model: "claude-haiku-5-5",
        menuSearch: { embedder, index: createMemoryIndex(largeMenu, largeEmbeddings), k: 5, perPart: 3 },
      },
      { ...message, text: "плов" },
    );

    assert.ok(provider.requests[0]?.system.includes("big_hot_plov"));
    assert.equal(logged.mock.callCount(), 1);
  });

  test("answers a question asked together with an order", async () => {
    const { store, saved } = fakeStore();
    const answers = [
      JSON.stringify({
        status: "order",
        items: [{ menu_item_id: "plov", quantity: 1, removed_ingredients: [] }],
        allergies: [],
        other_allergies: [],
        has_question: true,
      }),
      "В Медеуский район около 45 минут.",
    ];
    let call = 0;
    const provider: LlmProvider = {
      name: "anthropic",
      complete: async () => ({
        text: answers[call++] ?? "",
        stopReason: "end",
        inputTokens: 1,
        outputTokens: 1,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        latencyMs: 1,
        toolCalls: [],
      }),
    };

    const result = await handleMessage(
      { store, provider, model: "claude-haiku-5-5" },
      { ...message, text: "плов, и через сколько привезете в Медеуский?" },
    );

    assert.equal(saved.length, 1);
    assert.match(result.reply, /^Ваш заказ:/);
    assert.match(result.reply, /около 45 минут\.$/);
  });

  test("does not save an order under the minimum and lists what is in it", async () => {
    const { store, saved } = fakeStore({ restaurant: { ...restaurant, opens_at: "00:00", closes_at: "00:00" } });
    const reply = JSON.stringify({
      status: "order",
      items: [{ menu_item_id: "drink_cola", quantity: 1, removed_ingredients: [] }],
      allergies: [],
      other_allergies: [],
      has_question: false,
    });

    const result = await handleMessage(
      { store, provider: fakeProvider(reply), model: "claude-haiku-5-5" },
      { ...message, text: "колу" },
    );

    assert.deepEqual(saved, []);
    assert.match(result.reply, /Минимальная сумма заказа 3000 тг, сейчас 700 тг/);
    assert.match(result.reply, /Coca-Cola 0\.5 x1, 700 тг/);
  });

  test("cancels the order shown before when the changed one falls under the minimum", async () => {
    const { store, resolved } = fakeStore({
      restaurant: { ...restaurant, opens_at: "00:00", closes_at: "00:00" },
      pendingOrderId: "order-7",
    });
    const reply = JSON.stringify({
      status: "order",
      items: [{ menu_item_id: "plov", quantity: 1, removed_ingredients: [] }],
      allergies: [],
      other_allergies: [],
      has_question: false,
    });

    await handleMessage(
      { store, provider: fakeProvider(reply), model: "claude-haiku-5-5" },
      { ...message, text: "убери один плов" },
    );

    assert.deepEqual(resolved, ["cancelled"]);
  });

  test("asks about allergies under the first order summary only", async () => {
    const reply = JSON.stringify({
      status: "order",
      items: [{ menu_item_id: "plov", quantity: 2, removed_ingredients: [] }],
      allergies: [],
      other_allergies: [],
      has_question: false,
    });
    const first = await handleMessage(
      { store: fakeStore().store, provider: fakeProvider(reply), model: "claude-haiku-5-5" },
      { ...message, text: "два плова" },
    );
    assert.match(first.reply, /аллергия/);

    const history = [{ role: "bot" as const, text: first.reply }];
    const second = await handleMessage(
      { store: fakeStore({ history }).store, provider: fakeProvider(reply), model: "claude-haiku-5-5" },
      { ...message, text: "два плова" },
    );
    assert.doesNotMatch(second.reply, /аллергия/);
  });

  test("does not save an order while the restaurant is closed", async () => {
    const { store, saved, messages } = fakeStore({ restaurant });
    const reply = JSON.stringify({
      status: "order",
      items: [{ menu_item_id: "plov", quantity: 1, removed_ingredients: [] }],
      allergies: [],
      other_allergies: [],
      has_question: false,
    });

    const result = await handleMessage(
      // 00:44 in Almaty, as in the live chat
      { store, provider: fakeProvider(reply), model: "claude-haiku-5-5", now: () => new Date("2026-12-17T19:44:00Z") },
      { ...message, text: "плов" },
    );

    assert.deepEqual(saved, []);
    assert.match(result.reply, /закрыт, мы работаем с 10:00 до 23:00/);
    assert.equal(messages.at(-1)?.text, result.reply);
  });

  test("does not confirm an order while the restaurant is closed", async () => {
    const { store, resolved } = fakeStore({ restaurant, pendingOrderId: "order-7" });

    const result = await handleMessage(
      {
        store,
        provider: fakeProvider(JSON.stringify({ status: "confirm", has_question: false })),
        model: "claude-haiku-5-5",
        now: () => new Date("2026-12-17T19:44:00Z"),
      },
      { ...message, text: "да" },
    );

    assert.deepEqual(resolved, []);
    assert.match(result.reply, /закрыт/);
  });

  test("takes an order during opening hours", async () => {
    const { store, saved } = fakeStore({ restaurant });
    const reply = JSON.stringify({
      status: "order",
      items: [{ menu_item_id: "plov", quantity: 2, removed_ingredients: [] }],
      allergies: [],
      other_allergies: [],
      has_question: false,
    });

    await handleMessage(
      { store, provider: fakeProvider(reply), model: "claude-haiku-5-5", now: () => new Date("2026-12-17T09:00:00Z") },
      { ...message, text: "плов" },
    );

    assert.equal(saved.length, 1);
  });

  test("stops calling the model once the daily budget is spent", async (t) => {
    t.mock.method(console, "error", () => {});
    const { store, messages } = fakeStore({ spentUsd: 5 });
    const provider = fakeProvider("{}");

    const result = await handleMessage({ store, provider, model: "claude-haiku-5-5", dailyBudgetUsd: 5 }, message);

    assert.equal(result.reply, PAUSED_REPLY);
    assert.equal(provider.requests.length, 0);
    assert.deepEqual(messages, []);
  });

  test("keeps answering under the daily budget", async () => {
    const { store } = fakeStore({ spentUsd: 4.99 });
    const provider = fakeProvider(JSON.stringify({ status: "not_order" }));

    await handleMessage({ store, provider, model: "claude-haiku-5-5", dailyBudgetUsd: 5 }, message);

    assert.ok(provider.requests.length > 0);
  });

  test("refuses an eleventh message in a minute without calling the model or saving it", async () => {
    const { store, messages, logs } = fakeStore({ recentMessages: 10 });
    const provider = fakeProvider("{}");

    const result = await handleMessage({ store, provider, model: "claude-haiku-5-5" }, message);

    assert.equal(result.ok, false);
    assert.equal(result.reply, TOO_MANY_MESSAGES_REPLY);
    assert.equal(provider.requests.length, 0);
    assert.deepEqual(messages, []);
    assert.deepEqual(logs, []);
  });

  test("does not save more than 50 of one dish and points to the phone", async () => {
    const { store, saved, resolved } = fakeStore({ pendingOrderId: "order-7" });
    const reply = JSON.stringify({
      status: "order",
      items: [{ menu_item_id: "plov", quantity: 100, removed_ingredients: [] }],
      allergies: [],
      other_allergies: [],
      has_question: false,
    });

    const result = await handleMessage({ store, provider: fakeProvider(reply), model: "claude-haiku-5-5" }, message);

    assert.deepEqual(saved, []);
    assert.deepEqual(resolved, ["cancelled"]);
    assert.match(result.reply, /до 50 порций одного блюда, а у вас «Плов» x100/);
    assert.match(result.reply, /\+7 700 000 00 00/);
  });

  test("stops a chat after its messages for the day, without calling the model", async () => {
    const { store, messages, logs } = fakeStore({ messagesToday: 60 });
    const provider = fakeProvider("{}");

    const result = await handleMessage({ store, provider, model: "claude-haiku-5-5" }, message);

    assert.equal(result.reply, TOO_MANY_TODAY_REPLY);
    assert.equal(provider.requests.length, 0);
    assert.deepEqual(messages, []);
    assert.deepEqual(logs, []);
  });

  test("answers a too long message without calling the model", async () => {
    const { store, logs } = fakeStore();
    const provider = fakeProvider("{}");

    const result = await handleMessage(
      { store, provider, model: "claude-haiku-5-5" },
      { ...message, text: "плов ".repeat(MAX_MESSAGE_LENGTH) },
    );

    assert.equal(result.ok, false);
    assert.equal(provider.requests.length, 0);
    assert.equal(logs.length, 0);
  });

  test("hands a question to the agent and leaves the pending order alone", async () => {
    const { store, saved, logs, resolved, messages } = fakeStore({ pendingOrderId: "order-7" });
    const answers: Partial<CompletionResult>[] = [
      { text: JSON.stringify({ status: "question" }) },
      { stopReason: "tool_use", toolCalls: [{ id: "c1", name: "get_restaurant_info", input: {} }] },
      { text: "В Медеуский район около 45 минут." },
    ];
    let callCount = 0;
    const provider: LlmProvider = {
      name: "anthropic",
      complete: async () => ({
        text: "",
        stopReason: "end",
        toolCalls: [],
        inputTokens: 100,
        outputTokens: 10,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        latencyMs: 5,
        ...answers[callCount++],
      }),
    };

    const result = await handleMessage(
      { store, provider, model: "claude-haiku-5-5" },
      { ...message, text: "сколько ждать доставку в Медеуский?" },
    );

    assert.equal(result.reply, "В Медеуский район около 45 минут.");
    assert.equal(saved.length, 0);
    assert.deepEqual(resolved, []);
    assert.deepEqual(
      logs.map((log) => log.purpose),
      ["extract_order", "answer_question", "answer_question"],
    );
    assert.equal(messages.at(-1)?.text, "В Медеуский район около 45 минут.");
  });

  test("lets the agent answer thanks instead of a fixed text", async () => {
    const { store, logs } = fakeStore();
    const answers: Partial<CompletionResult>[] = [
      { text: JSON.stringify({ status: "not_order" }) },
      { text: "Пожалуйста!" },
    ];
    let callCount = 0;
    const provider: LlmProvider = {
      name: "anthropic",
      complete: async () => ({
        text: "",
        stopReason: "end",
        toolCalls: [],
        inputTokens: 100,
        outputTokens: 10,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        latencyMs: 5,
        ...answers[callCount++],
      }),
    };

    const result = await handleMessage({ store, provider, model: "claude-haiku-5-5" }, { ...message, text: "спасибо" });

    assert.equal(result.reply, "Пожалуйста!");
    assert.deepEqual(
      logs.map((log) => log.purpose),
      ["extract_order", "answer_question"],
    );
  });

  test("rejects a restaurant with no menu", async () => {
    const { store } = fakeStore();

    await assert.rejects(
      handleMessage(
        { store, provider: fakeProvider("{}"), model: "claude-haiku-5-5" },
        { ...message, restaurantId: "nope" },
      ),
      UnknownRestaurantError,
    );
  });
});
