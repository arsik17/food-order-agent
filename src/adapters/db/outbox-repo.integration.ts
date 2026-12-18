import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { confirmPendingOrder, saveOrder } from "./order-repo.ts";
import { createPgOutbox } from "./outbox-repo.ts";
import { delivery, item, minutesAgo, newScope, testDb } from "./test-support.ts";

// claimDue takes every due entry in the database, so on a local database in use it may also claim
// leftover entries of earlier runs. the checks below only look at the entries these tests made
const db = testDb();
after(() => db.end());
const outbox = createPgOutbox(db);

async function confirmedOrder(): Promise<string> {
  const scope = await newScope(db);
  await saveOrder(db, { ...scope, delivery, rawMessage: "плов и колу", items: [item("plov", 2), item("drink_cola")] });
  const confirmed = await confirmPendingOrder(db, scope, minutesAgo(30));
  if (!confirmed) {
    throw new Error("no order was confirmed");
  }
  return confirmed.id;
}

async function entryOf(orderId: string) {
  const { rows } = await db.query<{
    status: string;
    attempts: number;
    next_attempt_at: Date;
    last_error: string | null;
  }>("select status, attempts, next_attempt_at, last_error from crm_outbox where order_id = $1", [orderId]);
  return rows[0];
}

describe("crm outbox", () => {
  test("two workers claiming at once never get the same entry", async () => {
    const orders = await Promise.all([confirmedOrder(), confirmedOrder(), confirmedOrder()]);
    const [first, second] = await Promise.all([outbox.claimDue(1000), outbox.claimDue(1000)]);
    const claimed = [...first, ...second].map((entry) => entry.orderId);
    assert.equal(new Set(claimed).size, claimed.length);
    for (const orderId of orders) {
      assert.equal(claimed.filter((id) => id === orderId).length, 1);
    }
  });

  test("a claimed entry is not claimed again while its lease lasts", async () => {
    const orderId = await confirmedOrder();
    const first = await outbox.claimDue(1000);
    const again = await outbox.claimDue(1000);
    assert.ok(first.some((entry) => entry.orderId === orderId));
    assert.ok(!again.some((entry) => entry.orderId === orderId));
  });

  test("builds the deal from the prices saved with the order", async () => {
    const orderId = await confirmedOrder();
    const deal = await outbox.loadDeal(orderId);
    assert.equal(deal.total, 2 * 2400 + 700 + delivery.fee);
    assert.deepEqual(deal.delivery, delivery);
    assert.equal(deal.items.length, 2);
    assert.equal(typeof deal.telegram_chat_id, "number");
  });

  test("a sent entry marks its order as sent", async () => {
    const orderId = await confirmedOrder();
    const entry = (await outbox.claimDue(1000)).find((claimed) => claimed.orderId === orderId);
    assert.ok(entry);
    await outbox.markSent(entry);
    assert.equal((await entryOf(orderId))?.status, "sent");
    const { rows } = await db.query<{ status: string }>("select status from orders where id = $1", [orderId]);
    assert.equal(rows[0]?.status, "sent_to_crm");
  });

  test("a failed attempt waits for its next time, the last one marks the order failed", async () => {
    const orderId = await confirmedOrder();
    const entry = (await outbox.claimDue(1000)).find((claimed) => claimed.orderId === orderId);
    assert.ok(entry);

    const later = new Date(Date.now() + 60_000);
    await outbox.markFailed(entry, "crm is down", later);
    const waiting = await entryOf(orderId);
    assert.equal(waiting?.status, "pending");
    assert.equal(waiting?.last_error, "crm is down");
    assert.ok(!(await outbox.claimDue(1000)).some((claimed) => claimed.orderId === orderId));

    await outbox.markFailed(entry, "crm is down", null);
    assert.equal((await entryOf(orderId))?.status, "failed");
    const { rows } = await db.query<{ status: string }>("select status from orders where id = $1", [orderId]);
    assert.equal(rows[0]?.status, "crm_failed");
  });
});
