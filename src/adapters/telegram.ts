import { z } from "zod";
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
});

export function parseUpdate(body: unknown): IncomingUpdate {
  const update = updateSchema.parse(body);
  const text = update.message?.text?.trim();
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

export function createTelegramClient(token: string, fetchFn: typeof fetch = fetch): TelegramClient {
  async function call(method: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    const response = await fetchFn(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(params),
      signal,
    });
    const body = apiResponseSchema.parse(await response.json());
    if (!body.ok) {
      throw new Error(`telegram ${method} failed: ${body.description ?? response.status}`);
    }
    return body.result;
  }

  return {
    async send(chatId, text) {
      await call("sendMessage", { chat_id: chatId, text });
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
