import assert from "node:assert/strict";
import { test } from "node:test";
import type { Deal } from "../crm/types.ts";
import { createWebhookCrm, signBody } from "./crm-webhook.ts";

const deal = { order_id: "order-1" } as Deal;
const secret = "s".repeat(32);

test("posts the deal with an idempotency key and a signature", async () => {
  let headers: Record<string, string> = {};
  let body = "";
  const fakeFetch = (async (_url: string, init: RequestInit) => {
    headers = init.headers as Record<string, string>;
    body = String(init.body);
    return new Response(null, { status: 200 });
  }) as typeof fetch;

  await createWebhookCrm("http://crm.test/deals", secret, fakeFetch).sendDeal(deal);

  assert.equal(headers["idempotency-key"], "order-1");
  assert.equal(headers["x-signature"], signBody(body, secret));
});

test("throws when the crm does not accept the deal", async () => {
  const fakeFetch = (async () => new Response(null, { status: 503 })) as typeof fetch;
  await assert.rejects(createWebhookCrm("http://crm.test/deals", secret, fakeFetch).sendDeal(deal), /503/);
});
