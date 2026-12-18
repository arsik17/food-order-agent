import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { signBody } from "../../../src/adapters/crm-webhook.ts";
import { handleDeal } from "./handler.ts";

const secret = "test-secret";
const deal = {
  order_id: "5b2f1f8e-3c1a-4a52-9d55-0c1f1b5a0e11",
  items: [{ name: "Плов", quantity: 2 }],
  delivery: { address: "Абая 10", district: "Медеуский" },
  total: 5300,
};

function memoryStore() {
  const saved = new Map<string, unknown>();
  return { saved, save: async (key: string, value: unknown) => !saved.has(key) && Boolean(saved.set(key, value)) };
}

function post(body: string, headers: Record<string, string>) {
  return new Request("https://crm.test/", { method: "POST", body, headers });
}

describe("demo crm", () => {
  test("saves a deal signed the way the bot signs it", async () => {
    const store = memoryStore();
    const body = JSON.stringify(deal);
    const response = await handleDeal(
      post(body, { "x-signature": signBody(body, secret), "idempotency-key": deal.order_id }),
      secret,
      store,
    );
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: "saved" });
    assert.deepEqual(store.saved.get(deal.order_id), deal);
  });

  test("keeps a retried deal once", async () => {
    const store = memoryStore();
    const body = JSON.stringify(deal);
    const headers = { "x-signature": signBody(body, secret), "idempotency-key": deal.order_id };
    await handleDeal(post(body, headers), secret, store);
    const again = await handleDeal(post(body, headers), secret, store);
    assert.equal(again.status, 200);
    assert.deepEqual(await again.json(), { status: "already saved" });
    assert.equal(store.saved.size, 1);
  });

  test("refuses a deal with a wrong signature or a changed body", async () => {
    const store = memoryStore();
    const body = JSON.stringify(deal);
    const changed = JSON.stringify({ ...deal, total: 1 });
    const wrongKey = await handleDeal(
      post(body, { "x-signature": signBody(body, "other"), "idempotency-key": deal.order_id }),
      secret,
      store,
    );
    const tampered = await handleDeal(
      post(changed, { "x-signature": signBody(body, secret), "idempotency-key": deal.order_id }),
      secret,
      store,
    );
    assert.equal(wrongKey.status, 401);
    assert.equal(tampered.status, 401);
    assert.equal(store.saved.size, 0);
  });

  test("does not save a copied deal again under a new key", async () => {
    const store = memoryStore();
    const body = JSON.stringify(deal);
    const signature = signBody(body, secret);
    await handleDeal(post(body, { "x-signature": signature, "idempotency-key": deal.order_id }), secret, store);
    const copy = await handleDeal(
      post(body, { "x-signature": signature, "idempotency-key": "another" }),
      secret,
      store,
    );
    assert.equal(copy.status, 400);
    assert.equal(store.saved.size, 1);
  });

  test("refuses a signed body that is not a deal", async () => {
    const body = JSON.stringify({ order_id: "x" });
    const response = await handleDeal(
      post(body, { "x-signature": signBody(body, secret), "idempotency-key": "x" }),
      secret,
      memoryStore(),
    );
    assert.equal(response.status, 400);
  });
});
