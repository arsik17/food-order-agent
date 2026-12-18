import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createTelegramClient, parseUpdate, splitMessage } from "./telegram.ts";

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

  test("cleans invisible characters out of the text", () => {
    const update = {
      update_id: 11,
      message: { message_id: 4, chat: { id: 42, type: "private" }, text: "пл\u200bов\u202e" },
    };
    assert.deepEqual(parseUpdate(update), { updateId: 11, message: { chatId: 42, text: "плов" } });
  });

  test("skips a message that is only invisible characters", () => {
    const update = {
      update_id: 12,
      message: { message_id: 5, chat: { id: 42, type: "private" }, text: "\u200b\u200b" },
    };
    assert.deepEqual(parseUpdate(update), { updateId: 12, message: null });
  });

  test("skips a message from a group chat", () => {
    const update = { update_id: 10, message: { message_id: 3, chat: { id: -100, type: "group" }, text: "да" } };
    assert.deepEqual(parseUpdate(update), { updateId: 10, message: null });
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

  test("sets the webhook with its secret and only message updates", async () => {
    const calls: { url: string; body: unknown }[] = [];
    const fakeFetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, body: JSON.parse(String(init.body)) });
      return new Response(JSON.stringify({ ok: true, result: true }));
    }) as typeof fetch;

    await createTelegramClient("TOKEN", fakeFetch).setWebhook("https://bot.example/telegram", "s".repeat(32));

    assert.deepEqual(calls, [
      {
        url: "https://api.telegram.org/botTOKEN/setWebhook",
        body: { url: "https://bot.example/telegram", secret_token: "s".repeat(32), allowed_updates: ["message"] },
      },
    ]);
  });

  test("throws when telegram says the call failed", async () => {
    const fakeFetch = (async () =>
      new Response(JSON.stringify({ ok: false, description: "chat not found" }))) as typeof fetch;
    await assert.rejects(createTelegramClient("TOKEN", fakeFetch).send(1, "x"), /chat not found/);
  });

  test("tries again after a network error and a 5xx, then sends", async () => {
    const answers = [
      () => {
        throw new TypeError("fetch failed");
      },
      () => new Response("<html>bad gateway</html>", { status: 502 }),
      () => new Response(JSON.stringify({ ok: true, result: {} })),
    ];
    let calls = 0;
    const fakeFetch = (async () => answers[calls++]?.()) as typeof fetch;
    const waits: number[] = [];

    await createTelegramClient("TOKEN", fakeFetch, async (ms) => waits.push(ms)).send(42, "привет");

    assert.equal(calls, 3);
    assert.deepEqual(waits, [1000, 2000]);
  });

  test("waits as long as telegram asks after a 429", async () => {
    const answers = [
      () =>
        new Response(JSON.stringify({ ok: false, description: "too many", parameters: { retry_after: 3 } }), {
          status: 429,
        }),
      () => new Response(JSON.stringify({ ok: true, result: {} })),
    ];
    let calls = 0;
    const fakeFetch = (async () => answers[calls++]?.()) as typeof fetch;
    const waits: number[] = [];

    await createTelegramClient("TOKEN", fakeFetch, async (ms) => waits.push(ms)).send(42, "привет");

    assert.deepEqual(waits, [3000]);
  });

  test("does not try again when the chat does not exist", async () => {
    let calls = 0;
    const fakeFetch = (async () => {
      calls++;
      return new Response(JSON.stringify({ ok: false, description: "chat not found" }), { status: 400 });
    }) as typeof fetch;
    await assert.rejects(createTelegramClient("TOKEN", fakeFetch, async () => {}).send(1, "x"), /chat not found/);
    assert.equal(calls, 1);
  });

  test("sends a text longer than one telegram message in parts", async () => {
    const sent: string[] = [];
    const fakeFetch = (async (_url: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)).text);
      return new Response(JSON.stringify({ ok: true, result: {} }));
    }) as typeof fetch;
    const text = `${"а".repeat(3000)}\n${"б".repeat(3000)}`;

    await createTelegramClient("TOKEN", fakeFetch).send(42, text);

    assert.deepEqual(sent, ["а".repeat(3000), "б".repeat(3000)]);
  });
});

describe("splitMessage", () => {
  test("leaves a short text whole and cuts a line with no break at the limit", () => {
    assert.deepEqual(splitMessage("привет"), ["привет"]);
    assert.deepEqual(splitMessage("абвгд", 2), ["аб", "вг", "д"]);
  });
});
