import { z } from "zod";
import type { IncomingText, Messenger } from "../messaging/messenger.ts";

// only the fields we use. stickers, photos and edited messages come without text and are skipped
const updateSchema = z.object({
  update_id: z.number().int(),
  message: z
    .object({
      chat: z.object({ id: z.number().int() }),
      text: z.string().optional(),
    })
    .optional(),
});

const apiResponseSchema = z.object({
  ok: z.boolean(),
  description: z.string().optional(),
  result: z.unknown().optional(),
});

export type ParsedUpdate = {
  updateId: number;
  message: IncomingText | null;
};

export function parseUpdate(body: unknown): ParsedUpdate {
  const update = updateSchema.parse(body);
  const text = update.message?.text?.trim();
  return {
    updateId: update.update_id,
    message: update.message && text ? { chatId: update.message.chat.id, text } : null,
  };
}

export type TelegramClient = Messenger & {
  getUpdates(offset: number, timeoutSeconds: number): Promise<ParsedUpdate[]>;
};

export function createTelegramClient(token: string, fetchFn: typeof fetch = fetch): TelegramClient {
  async function call(method: string, params: Record<string, unknown>): Promise<unknown> {
    const response = await fetchFn(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(params),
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
    async getUpdates(offset, timeoutSeconds) {
      const result = await call("getUpdates", { offset, timeout: timeoutSeconds, allowed_updates: ["message"] });
      return z.array(z.unknown()).parse(result).map(parseUpdate);
    },
  };
}
