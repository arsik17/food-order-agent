import { log, withLogContext } from "./logger.ts";
import type { ChatQueue } from "./messaging/chat-queue.ts";
import type { IncomingUpdate, Messenger, UpdateLog } from "./messaging/messenger.ts";
import { type Deps, handleMessage } from "./ordering/handle-message.ts";
import { ERROR_REPLY, WELCOME_REPLY } from "./ordering/reply.ts";

// the whole message is one command, like "/start" or "/help@some_bot". "/2 пиццы" is an order, not a command
const COMMAND = /^\/[a-z0-9_]+(@\w+)?$/i;

export type BotDeps = {
  deps: Deps;
  messenger: Messenger;
  updates: UpdateLog;
  chats: ChatQueue;
  restaurantId: string;
};

// never throws: a failed webhook is resent by telegram, and the same order would be handled twice.
// errors are logged, and the customer gets a short apology instead of silence
export async function answer(bot: BotDeps, update: IncomingUpdate): Promise<void> {
  if (!(await bot.updates.markSeen(update.updateId)) || !update.message) {
    return;
  }
  const { chatId, text } = update.message;

  // telegram commands are not orders, so they are answered without the model
  if (COMMAND.test(text)) {
    await send(bot, chatId, WELCOME_REPLY);
    return;
  }

  // every log line of this message carries its update and chat. the text itself is not logged: it can hold
  // an address or an allergy, and it is in the messages table anyway
  const fields = { updateId: update.updateId, chatId, restaurantId: bot.restaurantId };
  await withLogContext(fields, () =>
    // the reply is sent inside the queue too, so the customer gets answers in the order of their messages
    bot.chats(chatId, async () => {
      const startedAt = performance.now();
      let reply: string;
      try {
        const result = await handleMessage(bot.deps, { restaurantId: bot.restaurantId, chatId, text });
        reply = result.reply;
        log.info("message handled", {
          status: result.ok ? result.decision.status : result.error,
          orderId: result.ok ? result.orderId : null,
          textLength: text.length,
          ms: Math.round(performance.now() - startedAt),
        });
      } catch (error) {
        log.error("message failed", error);
        reply = ERROR_REPLY;
      }
      await send(bot, chatId, reply);
    }),
  );
}

async function send(bot: BotDeps, chatId: number, text: string): Promise<void> {
  try {
    await bot.messenger.send(chatId, text);
  } catch (error) {
    log.error("reply was not sent", error);
  }
}
