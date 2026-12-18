import assert from "node:assert/strict";
import { after, describe, test } from "node:test";
import { cancelPendingOrder, confirmPendingOrder, lastConfirmedAt, loadPendingItems, saveOrder } from "./order-repo.ts";
import { item, minutesAgo, newScope, testDb } from "./test-support.ts";

const db = testDb();
after(() => db.end());

async function orderRow(id: string) {
  const { rows } = await db.query<{ status: string; confirmed_at: Date | null; queued: boolean }>(
    `select o.status, o.confirmed_at, exists (select 1 from crm_outbox x where x.order_id = o.id) as queued
     from orders o where o.id = $1`,
    [id],
  );
  return rows[0];
}

describe("saveOrder", () => {
  test("copies the menu price into the order", async () => {
    const scope = await newScope(db);
    const id = await saveOrder(db, { ...scope, rawMessage: "два плова", items: [item("plov", 2)] });
    const { rows } = await db.query<{ unit_price: number; quantity: number }>(
      "select unit_price, quantity from order_items where order_id = $1",
      [id],
    );
    assert.deepEqual(rows, [{ unit_price: 2400, quantity: 2 }]);
  });

  test("cancels the pending order it replaces", async () => {
    const scope = await newScope(db);
    const first = await saveOrder(db, { ...scope, rawMessage: "плов", items: [item("plov")] });
    await saveOrder(db, { ...scope, rawMessage: "колу", items: [item("drink_cola")] });
    assert.equal((await orderRow(first))?.status, "cancelled");
  });

  test("saves nothing when a dish is not on the menu", async () => {
    const scope = await newScope(db);
    await assert.rejects(
      saveOrder(db, { ...scope, rawMessage: "плов и шаурму", items: [item("plov"), item("shawarma")] }),
      /not found/,
    );
    const { rows } = await db.query("select 1 from orders where customer_id = $1", [scope.customerId]);
    assert.equal(rows.length, 0);
  });
});

describe("confirmPendingOrder", () => {
  test("confirms, stamps the time and queues the order for the crm in one go", async () => {
    const scope = await newScope(db);
    const id = await saveOrder(db, { ...scope, rawMessage: "плов", items: [item("plov")] });
    const confirmed = await confirmPendingOrder(db, scope, minutesAgo(30));
    assert.deepEqual(confirmed, { id, unavailable: [] });
    const row = await orderRow(id);
    assert.equal(row?.status, "confirmed");
    assert.ok(row?.confirmed_at);
    assert.equal(row?.queued, true);
    assert.ok((await lastConfirmedAt(db, scope)) !== null);
  });

  test("cancels instead when a dish ran out after the order was shown", async () => {
    const scope = await newScope(db);
    const id = await saveOrder(db, { ...scope, rawMessage: "плов и колу", items: [item("plov"), item("drink_cola")] });
    await db.query("update menu_items set is_available = false where id = 'plov'");
    try {
      const confirmed = await confirmPendingOrder(db, scope, minutesAgo(30));
      assert.deepEqual(confirmed, { id, unavailable: ["Плов"] });
    } finally {
      await db.query("update menu_items set is_available = true where id = 'plov'");
    }
    const row = await orderRow(id);
    assert.equal(row?.status, "cancelled");
    assert.equal(row?.confirmed_at, null);
    assert.equal(row?.queued, false);
  });

  test("finds nothing when there is no pending order", async () => {
    assert.equal(await confirmPendingOrder(db, await newScope(db), minutesAgo(30)), null);
  });

  test("does not confirm a pending order older than the dialog window", async () => {
    const scope = await newScope(db);
    const id = await saveOrder(db, { ...scope, rawMessage: "плов", items: [item("plov")] });
    await db.query("update orders set created_at = now() - interval '2 hours' where id = $1", [id]);
    assert.equal(await confirmPendingOrder(db, scope, minutesAgo(30)), null);
  });

  test("confirms an order once, even when two yes messages arrive together", async () => {
    const scope = await newScope(db);
    await saveOrder(db, { ...scope, rawMessage: "плов", items: [item("plov")] });
    const results = await Promise.all([
      confirmPendingOrder(db, scope, minutesAgo(30)),
      confirmPendingOrder(db, scope, minutesAgo(30)),
    ]);
    assert.equal(results.filter((result) => result !== null).length, 1);
    const { rows } = await db.query(
      "select 1 from crm_outbox x join orders o on o.id = x.order_id where o.customer_id = $1",
      [scope.customerId],
    );
    assert.equal(rows.length, 1);
  });
});

describe("cancelPendingOrder", () => {
  test("cancels the pending order and does not queue it", async () => {
    const scope = await newScope(db);
    const id = await saveOrder(db, { ...scope, rawMessage: "плов", items: [item("plov")] });
    assert.equal(await cancelPendingOrder(db, scope, minutesAgo(30)), id);
    const row = await orderRow(id);
    assert.equal(row?.status, "cancelled");
    assert.equal(row?.queued, false);
  });
});

describe("loadPendingItems", () => {
  test("returns the items of the order waiting for a yes", async () => {
    const scope = await newScope(db);
    await saveOrder(db, { ...scope, rawMessage: "плов", items: [item("plov", 2, ["нут"]), item("drink_cola")] });
    assert.deepEqual(await loadPendingItems(db, scope, minutesAgo(30)), [item("plov", 2, ["нут"]), item("drink_cola")]);
  });

  test("returns null when nothing is pending", async () => {
    const scope = await newScope(db);
    const id = await saveOrder(db, { ...scope, rawMessage: "плов", items: [item("plov")] });
    await cancelPendingOrder(db, scope, minutesAgo(30));
    assert.ok(id);
    assert.equal(await loadPendingItems(db, scope, minutesAgo(30)), null);
  });
});

describe("orders table", () => {
  test("refuses a confirmed order without a confirmation time", async () => {
    const scope = await newScope(db);
    const id = await saveOrder(db, { ...scope, rawMessage: "плов", items: [item("plov")] });
    await assert.rejects(db.query("update orders set status = 'confirmed' where id = $1", [id]), /confirmed_at/);
  });
});
