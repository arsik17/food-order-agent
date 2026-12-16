import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createTelegramClient, parseUpdate } from "./telegram.ts";

describe("parseUpdate", () => {
  test("takes chat id and text from a text message", () => {
    const update = {
      update_id: 7,
      message: { message_id: 1, chat: { id: 42, type: "private" }, text: " две маргариты " },
    };
    assert.deepEqual(parseUpdate(update), { updateId: 7, message: { chatId: 42, text: "две маргариты" } });
  });

  test("skips a message without text, like a sticker", () => {
    const update = { update_id: 8, message: { message_id: 2, chat: { id: 42, type: "private" }, sticker: {} } };
    assert.deepEqual(parseUpdate(update), { updateId: 8, message: null });
  });

  test("skips updates that are not new messages", () => {
    assert.deepEqual(parseUpdate({ update_id: 9, edited_message: { text: "x" } }), { updateId: 9, message: null });
  });

  test("rejects a body that is not an update", () => {
    assert.throws(() => parseUpdate({ hello: "world" }));
  });
});

describe("telegram client", () => {
  test("sends a message through the bot api", async () => {
    const calls: { url: string; body: unknown }[] = [];
    const fakeFetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ ok: true, result: {} }));
    }) as typeof fetch;

    await createTelegramClient("TOKEN", fakeFetch).send(42, "привет");

    assert.deepEqual(calls, [
      { url: "https://api.telegram.org/botTOKEN/sendMessage", body: { chat_id: 42, text: "привет" } },
    ]);
  });

  test("throws when telegram says the call failed", async () => {
    const fakeFetch = (async () =>
      new Response(JSON.stringify({ ok: false, description: "chat not found" }))) as typeof fetch;
    await assert.rejects(createTelegramClient("TOKEN", fakeFetch).send(1, "x"), /chat not found/);
  });
});
