import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { addLogContext, log, withLogContext } from "./logger.ts";

let lines: string[];
beforeEach(() => {
  lines = [];
  mock.method(console, "log", (line: string) => lines.push(line));
  mock.method(console, "error", (line: string) => lines.push(line));
});
afterEach(() => {
  mock.restoreAll();
});

const parsed = () => lines.map((line) => JSON.parse(line));

test("writes one json object per line with level and message", () => {
  log.info("listening", { port: 3000 });
  const [line] = parsed();
  assert.equal(line.level, "info");
  assert.equal(line.msg, "listening");
  assert.equal(line.port, 3000);
  assert.ok(line.time);
});

test("adds the context of the message being handled to every line", async () => {
  await withLogContext({ chatId: 42 }, async () => {
    log.info("message handled");
    addLogContext({ orderId: "order-1" });
    log.warn("slow answer");
  });
  log.info("outside");
  const [first, second, outside] = parsed();
  assert.equal(first.chatId, 42);
  assert.equal(first.orderId, undefined);
  assert.equal(second.orderId, "order-1");
  assert.equal(outside.chatId, undefined);
});

test("keeps two messages handled at once apart", async () => {
  await Promise.all([
    withLogContext({ chatId: 1 }, async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      log.info("first");
    }),
    withLogContext({ chatId: 2 }, async () => {
      log.info("second");
    }),
  ]);
  const byMessage = Object.fromEntries(parsed().map((line) => [line.msg, line.chatId]));
  assert.deepEqual(byMessage, { first: 1, second: 2 });
});

test("logs an error with its message and stack", () => {
  log.error("handling failed", new Error("db is down"), { updateId: 7 });
  const [line] = parsed();
  assert.equal(line.level, "error");
  assert.equal(line.error.message, "db is down");
  assert.ok(line.error.stack);
  assert.equal(line.updateId, 7);
});
