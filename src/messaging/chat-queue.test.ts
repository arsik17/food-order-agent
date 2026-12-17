import assert from "node:assert/strict";
import { test } from "node:test";
import { createChatQueue } from "./chat-queue.ts";

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("runs messages of one chat in order, even when the first is slower", async () => {
  const queue = createChatQueue();
  const events: string[] = [];
  const slow = queue(1, async () => {
    events.push("first start");
    await delay(30);
    events.push("first end");
  });
  const fast = queue(1, async () => {
    events.push("second start");
  });
  await Promise.all([slow, fast]);
  assert.deepEqual(events, ["first start", "first end", "second start"]);
});

test("runs different chats in parallel", async () => {
  const queue = createChatQueue();
  const events: string[] = [];
  const one = queue(1, async () => {
    await delay(30);
    events.push("chat 1");
  });
  const two = queue(2, async () => {
    events.push("chat 2");
  });
  await Promise.all([one, two]);
  assert.deepEqual(events, ["chat 2", "chat 1"]);
});

test("a failed message does not block the next one", async () => {
  const queue = createChatQueue();
  const failed = queue(1, async () => {
    throw new Error("model is down");
  });
  const next = queue(1, async () => "ok");
  await assert.rejects(failed, /model is down/);
  assert.equal(await next, "ok");
});

test("returns the result of the task", async () => {
  const queue = createChatQueue();
  assert.equal(await queue(1, async () => 42), 42);
});
