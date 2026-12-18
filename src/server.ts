import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { z } from "zod";
import { createWebhookCrm } from "./adapters/crm-webhook.ts";
import { createPgOutbox } from "./adapters/db/outbox-repo.ts";
import { createTelegramClient, parseUpdate } from "./adapters/telegram.ts";
import { createApp } from "./app.ts";
import { answer } from "./bot.ts";
import { config } from "./config.ts";
import { startCrmWorker } from "./crm/worker.ts";
import { log } from "./logger.ts";
import { handleMessage, UnknownRestaurantError } from "./ordering/handle-message.ts";

const MAX_BODY_BYTES = 16 * 1024;
// a message is usually handled in a few seconds, but a stalled provider, its retry and the fallback model
// can take close to two minutes. the update is already marked seen, so a message cut off here is lost.
// render waits maxShutdownDelaySeconds (render.yaml) before it kills the process; this stays under it.
// locally a second Ctrl+C stops at once
const SHUTDOWN_TIMEOUT_MS = 110_000;

const messageBodySchema = z.object({
  restaurant_id: z.string().min(1),
  chat_id: z.number().int(),
  text: z.string().trim().min(1),
});

class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const { db, deps, updates, chats } = createApp();
const telegram = config.TELEGRAM_BOT_TOKEN ? createTelegramClient(config.TELEGRAM_BOT_TOKEN) : null;
const crmWorker = startWorkerIfAsked();

function startWorkerIfAsked() {
  if (!config.RUN_CRM_WORKER) {
    return null;
  }
  // checked in env.ts already; this only tells typescript
  if (!config.CRM_WEBHOOK_URL || !config.CRM_WEBHOOK_SECRET) {
    throw new Error("RUN_CRM_WORKER needs CRM_WEBHOOK_URL and CRM_WEBHOOK_SECRET");
  }
  return startCrmWorker(createPgOutbox(db), createWebhookCrm(config.CRM_WEBHOOK_URL, config.CRM_WEBHOOK_SECRET));
}

const server = createServer(async (req, res) => {
  try {
    if (req.method === "GET" && req.url === "/health") {
      await handleHealth(res);
    } else if (req.method === "POST" && req.url === "/message" && config.ENABLE_TEST_ROUTE) {
      await handleTestMessage(req, res);
    } else if (req.method === "POST" && req.url === "/telegram") {
      await handleTelegramWebhook(req, res);
    } else {
      throw new HttpError(404, "not found");
    }
  } catch (error) {
    if (error instanceof HttpError) {
      sendJson(res, error.status, { error: error.message });
      return;
    }
    if (error instanceof UnknownRestaurantError) {
      sendJson(res, 404, { error: error.message });
      return;
    }
    log.error("request failed", error, { method: req.method, url: req.url });
    sendJson(res, 500, { error: "internal error" });
  }
});

server.listen(config.PORT, config.HOST, () => {
  log.info("listening", { port: config.PORT });
});

// on a stop signal: take no new requests, let the open ones finish, then close the database pool
function shutdown(signal: string): void {
  log.info("stopping, finishing open requests", { signal });
  server.close(async () => {
    await crmWorker?.stop();
    await db.end();
    log.info("stopped");
  });
  server.closeIdleConnections();
  setTimeout(() => {
    log.warn("requests did not finish in time, exiting");
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS).unref();
}
process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));

// for the hosting platform: the process answers and the database is reachable
async function handleHealth(res: ServerResponse): Promise<void> {
  try {
    await db.query("select 1");
    sendJson(res, 200, { ok: true });
  } catch (error) {
    log.error("health check failed", error);
    sendJson(res, 503, { ok: false });
  }
}

// for trying the bot with curl, without a messenger
async function handleTestMessage(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const parsed = messageBodySchema.safeParse(await readJson(req));
  if (!parsed.success) {
    throw new HttpError(400, z.prettifyError(parsed.error));
  }
  const { restaurant_id, chat_id, text } = parsed.data;
  const result = await chats(chat_id, () =>
    handleMessage(deps, { restaurantId: restaurant_id, chatId: chat_id, text }),
  );
  sendJson(
    res,
    200,
    result.ok
      ? { ok: true, reply: result.reply, decision: result.decision, order_id: result.orderId }
      : { ok: false, reply: result.reply, error: result.error },
  );
}

async function handleTelegramWebhook(req: IncomingMessage, res: ServerResponse): Promise<void> {
  if (!telegram || !config.TELEGRAM_WEBHOOK_SECRET) {
    throw new HttpError(404, "not found");
  }
  if (!sameSecret(req.headers["x-telegram-bot-api-secret-token"], config.TELEGRAM_WEBHOOK_SECRET)) {
    throw new HttpError(401, "unauthorized");
  }
  const update = parseUpdate(await readJson(req));
  await answer({ deps, messenger: telegram, updates, chats, restaurantId: config.TELEGRAM_RESTAURANT_ID }, update);
  sendJson(res, 200, { ok: true });
}

// compares in constant time, so the answer time does not hint how much of the secret was right
function sameSecret(received: string | string[] | undefined, expected: string): boolean {
  if (typeof received !== "string") {
    return false;
  }
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const raw = await readBody(req);
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, "body is not valid json");
  }
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      throw new HttpError(413, "body is too large");
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function sendJson(res: ServerResponse, status: number, data: unknown): void {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}
