import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { answer, type BotDeps } from "./bot.ts";
import type { LlmProvider } from "./llm/types.ts";
import { createChatQueue } from "./messaging/chat-queue.ts";
import { ERROR_REPLY, WELCOME_REPLY } from "./ordering/reply.ts";
import type { OrderStore } from "./ordering/store.ts";

// the store fails at the first step, so no model is ever called
const brokenStore = {
  loadMenu: async () => {
    throw new Error("db is down");
  },
} as unknown as OrderStore;
const unusedProvider = {} as LlmProvider;

function fakeBot(options: { failSend?: boolean } = {}) {
  const sent: string[] = [];
  const seen = new Set<number>();
  const bot: BotDeps = {
    deps: { store: brokenStore, provider: unusedProvider, model: "claude-haiku-5-5" },
    messenger: {
      send: async (_chatId, text) => {
        if (options.failSend) {
          throw new Error("telegram is down");
        }
        sent.push(text);
      },
    },
    updates: {
      markSeen: async (updateId) => {
        if (seen.has(updateId)) {
          return false;
        }
        seen.add(updateId);
        return true;
      },
    },
    chats: createChatQueue(),
    restaurantId: "demo-almaty",
  };
  return { bot, sent };
}

const update = { updateId: 1, message: { chatId: 42, text: "плов" } };

// these tests break things on purpose, so the errors the bot logs are caught here instead of filling the test output
let logged: ReturnType<typeof mock.method>;
beforeEach(() => {
  logged = mock.method(console, "error", () => {});
});
afterEach(() => {
  mock.restoreAll();
});

test("apologizes instead of throwing when handling fails", async () => {
  const { bot, sent } = fakeBot();
  await answer(bot, update);
  assert.deepEqual(sent, [ERROR_REPLY]);
  assert.equal(logged.mock.callCount(), 1);
});

test("handles a resent update only once", async () => {
  const { bot, sent } = fakeBot();
  await answer(bot, update);
  await answer(bot, update);
  assert.equal(sent.length, 1);
});

test("answers /start with a welcome and without the model", async () => {
  const { bot, sent } = fakeBot();
  await answer(bot, { updateId: 2, message: { chatId: 42, text: "/start" } });
  assert.deepEqual(sent, [WELCOME_REPLY]);
});

test("treats text that only starts with a slash as a normal message", async () => {
  const { bot, sent } = fakeBot();
  await answer(bot, { updateId: 3, message: { chatId: 42, text: "/2 пиццы" } });
  // the broken store shows the message went to the order flow instead of the welcome
  assert.deepEqual(sent, [ERROR_REPLY]);
});

test("does not throw when the reply cannot be sent", async () => {
  const { bot } = fakeBot({ failSend: true });
  await assert.doesNotReject(answer(bot, update));
  assert.equal(logged.mock.callCount(), 2);
});
