import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import pg from "pg";
import { z } from "zod";
import { createPgStore } from "./adapters/db/pg-store.ts";
import { config } from "./config.ts";
import { createAnthropicProvider } from "./llm/anthropic.ts";
import { DEFAULT_MODEL } from "./llm/models.ts";
import { UnknownRestaurantError, handleMessage, type Deps } from "./ordering/handle-message.ts";

const MAX_BODY_BYTES = 16 * 1024;

const messageBodySchema = z.object({
  restaurant_id: z.string().min(1),
  chat_id: z.number().int(),
  text: z.string().trim().min(1).max(2000),
});

class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const db = new pg.Pool({ connectionString: config.DATABASE_URL });
const deps: Deps = {
  store: createPgStore(db),
  provider: createAnthropicProvider(config.ANTHROPIC_API_KEY),
  model: DEFAULT_MODEL,
};

const server = createServer(async (req, res) => {
  try {
    if (req.method !== "POST" || req.url !== "/message") {
      throw new HttpError(404, "not found");
    }

    const raw = await readBody(req);
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      throw new HttpError(400, "body is not valid json");
    }

    const parsed = messageBodySchema.safeParse(body);
    if (!parsed.success) {
      throw new HttpError(400, z.prettifyError(parsed.error));
    }

    const { restaurant_id, chat_id, text } = parsed.data;
    const result = await handleMessage(deps, { restaurantId: restaurant_id, chatId: chat_id, text });

    sendJson(res, 200, result.ok
      ? { ok: true, reply: result.reply, decision: result.decision, order_id: result.orderId }
      : { ok: false, reply: result.reply, error: result.error });
  } catch (error) {
    if (error instanceof HttpError) {
      sendJson(res, error.status, { error: error.message });
      return;
    }
    if (error instanceof UnknownRestaurantError) {
      sendJson(res, 404, { error: error.message });
      return;
    }
    console.error(error);
    sendJson(res, 500, { error: "internal error" });
  }
});

server.listen(config.PORT, "127.0.0.1", () => {
  console.log(`listening on http://localhost:${config.PORT}`);
});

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
