import { z } from "zod";

// what this demo crm keeps of a deal. the bot's outbox worker is the only sender
const dealSchema = z.object({
  order_id: z.uuid(),
  items: z.array(z.object({ name: z.string(), quantity: z.number().int().positive() })).min(1),
  delivery: z.object({ address: z.string().min(1), district: z.string().min(1) }),
  total: z.number().int().nonnegative(),
});

export type DealStore = {
  // false when a deal with this key is already saved: a retry of the same order
  save(key: string, deal: unknown): Promise<boolean>;
};

export async function handleDeal(request: Request, secret: string, store: DealStore): Promise<Response> {
  if (request.method !== "POST") {
    return json(405, { error: "only POST" });
  }
  const body = await request.text();
  const signature = request.headers.get("x-signature") ?? "";
  if (!(await validSignature(body, signature, secret))) {
    return json(401, { error: "bad signature" });
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return json(400, { error: "body is not json" });
  }
  const deal = dealSchema.safeParse(parsed);
  if (!deal.success) {
    return json(400, { error: z.prettifyError(deal.error) });
  }
  // the key is the signed order id, not the header alone: the header is outside the signature,
  // so a copied request with a new key would otherwise save the same deal twice
  if (request.headers.get("idempotency-key") !== deal.data.order_id) {
    return json(400, { error: "idempotency-key must be the order id" });
  }
  const saved = await store.save(deal.data.order_id, parsed);
  return json(200, { status: saved ? "saved" : "already saved" });
}

async function validSignature(body: string, signature: string, secret: string): Promise<boolean> {
  const key = await crypto.subtle.importKey("raw", encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, encode(body)));
  const expected = `sha256=${[...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  return sameText(expected, signature);
}

// compares every character, so the time of a wrong guess says nothing about how much of it was right
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let difference = 0;
  for (let i = 0; i < a.length; i++) {
    difference |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return difference === 0;
}

function encode(text: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(text) as Uint8Array<ArrayBuffer>;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}
