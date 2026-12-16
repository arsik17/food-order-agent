import { timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { signBody } from "../src/adapters/crm-webhook.ts";

// a stand-in crm for local testing. it checks the signature, ignores repeats, and fails on purpose
// in a share of requests (FAIL_RATE from 0 to 1) to show the retries working
const port = Number(process.env.MOCK_CRM_PORT ?? 4000);
const failRate = Number(process.env.FAIL_RATE ?? 0);
const secret = process.env.CRM_WEBHOOK_SECRET;
if (!secret) {
  throw new Error("CRM_WEBHOOK_SECRET is not set");
}

const deals = new Set<string>();

createServer(async (req, res) => {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks).toString("utf8");
  const key = String(req.headers["idempotency-key"] ?? "");

  const expected = Buffer.from(signBody(body, secret));
  const received = Buffer.from(String(req.headers["x-signature"] ?? ""));
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
    console.log(`401 bad signature`);
    res.writeHead(401).end();
    return;
  }
  if (Math.random() < failRate) {
    console.log(`503 failing on purpose for ${key}`);
    res.writeHead(503).end();
    return;
  }
  if (deals.has(key)) {
    console.log(`200 repeat of ${key}, ignored`);
    res.writeHead(200).end();
    return;
  }
  deals.add(key);
  const deal = JSON.parse(body) as { total: number; items: { name: string; quantity: number }[] };
  console.log(
    `200 new deal ${key}: ${deal.items.map((item) => `${item.name} x${item.quantity}`).join(", ")}, ${deal.total} KZT`,
  );
  res.writeHead(200).end();
}).listen(port, "127.0.0.1", () => {
  console.log(`mock crm on http://localhost:${port}, fail rate ${failRate}`);
});
