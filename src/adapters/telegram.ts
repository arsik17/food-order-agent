import { z } from "zod";
import { cleanText } from "../clean-text.ts";
import type { IncomingUpdate, Messenger } from "../messaging/messenger.ts";

// only the fields we use. stickers, photos and edited messages come without text and are skipped
const updateSchema = z.object({
  update_id: z.number().int(),
  message: z
    .object({
      chat: z.object({ id: z.number().int(), type: z.string() }),
      text: z.string().optional(),
    })
    .optional(),
});

const apiResponseSchema = z.object({
  ok: z.boolean(),
  description: z.string().optional(),
  result: z.unknown().optional(),
  parameters: z.object({ retry_after: z.number().optional() }).optional(),
});

// a telegram message holds at most this many characters
export const MAX_MESSAGE_LENGTH = 4096;
const CALL_TIMEOUT_MS = 10_000;
const SEND_ATTEMPTS = 3;
// telegram may ask to wait longer after a 429; the customer is better served by giving up after this
const MAX_WAIT_MS = 10_000;

// a network error, a timeout, a 5xx or a 429 can pass on a second try; a 400 like "chat not found" cannot
class TelegramError extends Error {
  readonly retryAfterMs: number | null;

  constructor(message: string, retryAfterMs: number | null) {
    super(message);
    this.retryAfterMs = retryAfterMs;
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// splits on line breaks where it can, so a long order summary is not cut in the middle of a line
export function splitMessage(text: string, limit = MAX_MESSAGE_LENGTH): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > limit) {
    const lineBreak = rest.lastIndexOf("\n", limit);
    const cut = lineBreak > 0 ? lineBreak : limit;
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, "");
  }
  parts.push(rest);
  return parts;
}

export function parseUpdate(body: unknown): IncomingUpdate {
  const update = updateSchema.parse(body);
  const text = cleanText(update.message?.text ?? "");
  return {
    updateId: update.update_id,
    // a customer is one chat. in a group every member would share one customer and could confirm,
    // cancel or read the order of another, so the bot only talks in private chats
    message:
      update.message && text && update.message.chat.type === "private"
        ? { chatId: update.message.chat.id, text }
        : null,
  };
}

export type TelegramClient = Messenger & {
  getUpdates(offset: number, timeoutSeconds: number, signal?: AbortSignal): Promise<IncomingUpdate[]>;
  // telegram sends the secret in a header of every webhook call, so the server can drop calls from anyone else
  setWebhook(url: string, secret: string): Promise<void>;
  // needed before long polling again: telegram refuses getUpdates while a webhook is set
  deleteWebhook(): Promise<void>;
};

export function createTelegramClient(
  token: string,
  fetchFn: typeof fetch = fetch,
  sleep: (ms: number) => Promise<unknown> = wait,
): TelegramClient {
  // getUpdates passes its own signal, because a long poll waits longer than the default timeout on purpose
  async function call(method: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    let response: Response;
    try {
      response = await fetchFn(`https://api.telegram.org/bot${token}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(params),
        signal: signal ?? AbortSignal.timeout(CALL_TIMEOUT_MS),
      });
    } catch (error) {
      throw new TelegramError(`telegram ${method} did not answer: ${String(error)}`, 0);
    }
    // a proxy in front of telegram can answer a 502 with html instead of json
    const parsed = apiResponseSchema.safeParse(await response.json().catch(() => null));
    if (!parsed.success) {
      throw new TelegramError(`telegram ${method} answered ${response.status}`, response.status >= 500 ? 0 : null);
    }
    const body = parsed.data;
    if (!body.ok) {
      const retryAfter = body.parameters?.retry_after;
      const retryable = response.status === 429 || response.status >= 500;
      throw new TelegramError(
        `telegram ${method} failed: ${body.description ?? response.status}`,
        retryable ? (retryAfter ?? 0) * 1000 : null,
      );
    }
    return body.result;
  }

  async function sendPart(chatId: number, text: string): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      try {
        await call("sendMessage", { chat_id: chatId, text });
        return;
      } catch (error) {
        const retryable = error instanceof TelegramError && error.retryAfterMs !== null;
        if (!retryable || attempt === SEND_ATTEMPTS || error.retryAfterMs > MAX_WAIT_MS) {
          throw error;
        }
        await sleep(Math.max(error.retryAfterMs, 1000 * attempt));
      }
    }
  }

  return {
    async send(chatId, text) {
      for (const part of splitMessage(text)) {
        await sendPart(chatId, part);
      }
    },
    async getUpdates(offset, timeoutSeconds, signal) {
      const result = await call(
        "getUpdates",
        { offset, timeout: timeoutSeconds, allowed_updates: ["message"] },
        signal,
      );
      return z.array(z.unknown()).parse(result).map(parseUpdate);
    },
    async setWebhook(url, secret) {
      await call("setWebhook", { url, secret_token: secret, allowed_updates: ["message"] });
    },
    async deleteWebhook() {
      await call("deleteWebhook", {});
    },
  };
}
