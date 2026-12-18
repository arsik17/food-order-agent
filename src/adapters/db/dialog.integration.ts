import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { findOrCreateCustomer } from "./customer-repo.ts";
import { costSince, logLlmCall } from "./llm-call-repo.ts";
import { countCustomerMessages, loadRecentMessages, saveMessage } from "./message-repo.ts";
import { minutesAgo, newScope, randomChatId, testDb } from "./test-support.ts";
import { createPgUpdateLog } from "./update-log.ts";

const db = testDb();
after(() => db.end());

describe("customers", () => {
  test("two first messages at once create one customer", async () => {
    const chatId = randomChatId();
    const [first, second] = await Promise.all([findOrCreateCustomer(db, chatId), findOrCreateCustomer(db, chatId)]);
    assert.equal(first.id, second.id);
  });
});

describe("messages", () => {
  test("history comes oldest first and keeps the newest when it is cut", async () => {
    const scope = await newScope(db);
    for (const text of ["плов", "и колу", "без лука"]) {
      await saveMessage(db, scope, { role: "customer", text });
    }
    const history = await loadRecentMessages(db, scope, { since: minutesAgo(30), limit: 2 });
    assert.deepEqual(
      history.map((message) => message.text),
      ["и колу", "без лука"],
    );
  });

  test("history starts at the given time", async () => {
    const scope = await newScope(db);
    await saveMessage(db, scope, { role: "customer", text: "старый заказ" });
    await db.query("update messages set created_at = now() - interval '2 hours' where customer_id = $1", [
      scope.customerId,
    ]);
    await saveMessage(db, scope, { role: "customer", text: "новый" });
    const history = await loadRecentMessages(db, scope, { since: minutesAgo(30), limit: 50 });
    assert.deepEqual(
      history.map((message) => message.text),
      ["новый"],
    );
  });

  test("the per minute count takes only the customer's messages", async () => {
    const scope = await newScope(db);
    await saveMessage(db, scope, { role: "customer", text: "плов" });
    await saveMessage(db, scope, { role: "bot", text: "Ваш заказ" });
    await saveMessage(db, scope, { role: "customer", text: "да" });
    assert.equal(await countCustomerMessages(db, scope, minutesAgo(1)), 2);
  });
});

describe("model spend", () => {
  test("sums the cost of the calls since a moment", async () => {
    const before = await costSince(db, minutesAgo(1));
    const call = {
      provider: "anthropic" as const,
      model: "claude-haiku-5-5" as const,
      promptVersion: "test",
      inputTokens: 1,
      outputTokens: 1,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      latencyMs: 1,
      costUsd: 0.000005,
      response: "{}",
    };
    await logLlmCall(db, { call, customerId: null, purpose: "extract_order", orderId: null, error: null });
    await logLlmCall(db, { call, customerId: null, purpose: "answer_question", orderId: null, error: null });
    assert.ok(Math.abs((await costSince(db, minutesAgo(1))) - before - 0.00001) < 1e-9);
  });

  test("keeps the customer a call served, so a chat's calls can be found", async () => {
    const scope = await newScope(db);
    const call = {
      provider: "anthropic" as const,
      model: "claude-haiku-5-5" as const,
      promptVersion: "test",
      inputTokens: 1,
      outputTokens: 1,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      latencyMs: 1,
      costUsd: 0,
      response: "{}",
    };
    await logLlmCall(db, {
      call,
      customerId: scope.customerId,
      purpose: "answer_question",
      orderId: null,
      error: null,
    });
    const { rows } = await db.query("select purpose from llm_calls where customer_id = $1", [scope.customerId]);
    assert.deepEqual(rows, [{ purpose: "answer_question" }]);
  });
});

describe("telegram updates", () => {
  test("the same update delivered twice at once is handled once", async () => {
    const updates = createPgUpdateLog(db, "integration-test");
    const updateId = randomChatId();
    const results = await Promise.all([updates.markSeen(updateId), updates.markSeen(updateId)]);
    assert.deepEqual(results.toSorted(), [false, true]);
  });
});
