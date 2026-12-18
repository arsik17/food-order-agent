import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, mock, test } from "node:test";
import { deliverDue, MAX_ATTEMPTS, retryDelayMs } from "./deliver.ts";
import type { Crm, Deal, Outbox, OutboxEntry } from "./types.ts";

// delivery logs every attempt, which would fill the test output
beforeEach(() => {
  mock.method(console, "log", () => {});
  mock.method(console, "error", () => {});
});
afterEach(() => {
  mock.restoreAll();
});

const deal: Deal = {
  order_id: "order-1",
  restaurant_id: "demo-almaty",
  telegram_chat_id: 42,
  items: [{ menu_item_id: "plov", name: "Плов", quantity: 1, unit_price: 2400, removed_ingredients: [] }],
  delivery: { address: "Абая 10", district: "Медеуский", fee: 500, minutes: 45 },
  total: 2900,
  currency: "KZT",
  confirmed_at: "2026-12-16T10:00:00.000Z",
};

function fakeOutbox(entries: OutboxEntry[]) {
  const sent: number[] = [];
  const failed: { id: number; error: string; nextAttemptAt: Date | null }[] = [];
  const outbox: Outbox = {
    claimDue: async () => entries,
    loadDeal: async () => deal,
    markSent: async (entry) => {
      sent.push(entry.id);
    },
    markFailed: async (entry, error, nextAttemptAt) => {
      failed.push({ id: entry.id, error, nextAttemptAt });
    },
  };
  return { outbox, sent, failed };
}

const workingCrm: Crm = { sendDeal: async () => {} };
const brokenCrm: Crm = {
  sendDeal: async () => {
    throw new Error("crm answered 503");
  },
};
const now = () => new Date("2026-12-16T10:00:00.000Z");

describe("deliverDue", () => {
  test("marks a delivered deal as sent", async () => {
    const { outbox, sent, failed } = fakeOutbox([{ id: 1, orderId: "order-1", attempts: 1 }]);
    assert.deepEqual(await deliverDue(outbox, workingCrm, now), { sent: 1, failed: 0 });
    assert.deepEqual(sent, [1]);
    assert.equal(failed.length, 0);
  });

  test("schedules a retry when the crm fails", async () => {
    const { outbox, failed } = fakeOutbox([{ id: 1, orderId: "order-1", attempts: 3 }]);
    await deliverDue(outbox, brokenCrm, now);
    assert.deepEqual(failed, [
      { id: 1, error: "crm answered 503", nextAttemptAt: new Date("2026-12-16T10:00:20.000Z") },
    ]);
  });

  test("gives up after the last attempt", async () => {
    const { outbox, failed } = fakeOutbox([{ id: 1, orderId: "order-1", attempts: MAX_ATTEMPTS }]);
    await deliverDue(outbox, brokenCrm, now);
    assert.equal(failed[0]?.nextAttemptAt, null);
  });

  test("one failed deal does not stop the others", async () => {
    let calls = 0;
    const flakyCrm: Crm = {
      sendDeal: async () => {
        calls++;
        if (calls === 1) {
          throw new Error("timeout");
        }
      },
    };
    const { outbox, sent, failed } = fakeOutbox([
      { id: 1, orderId: "order-1", attempts: 1 },
      { id: 2, orderId: "order-2", attempts: 1 },
    ]);
    await deliverDue(outbox, flakyCrm, now);
    assert.deepEqual(sent, [2]);
    assert.equal(failed[0]?.id, 1);
  });
});

test("retry delay doubles and stops growing at an hour", () => {
  assert.deepEqual([1, 2, 3, 4].map(retryDelayMs), [5_000, 10_000, 20_000, 40_000]);
  assert.equal(retryDelayMs(30), 60 * 60 * 1000);
});
