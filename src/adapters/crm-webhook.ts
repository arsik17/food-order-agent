import { createHmac } from "node:crypto";
import type { Crm } from "../crm/types.ts";

const TIMEOUT_MS = 10_000;

export function signBody(body: string, secret: string): string {
  return `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
}

export function createWebhookCrm(url: string, secret: string, fetchFn: typeof fetch = fetch): Crm {
  return {
    async sendDeal(deal) {
      const body = JSON.stringify(deal);
      const response = await fetchFn(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          // the crm drops a deal it has already seen under this key, so a retry never makes a second deal
          "idempotency-key": deal.order_id,
          // lets the crm check that the deal comes from us
          "x-signature": signBody(body, secret),
        },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) {
        throw new Error(`crm answered ${response.status}`);
      }
    },
  };
}
