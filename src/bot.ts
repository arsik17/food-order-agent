import type { IncomingUpdate, Messenger, UpdateLog } from "./messaging/messenger.ts";
import { handleMessage, type Deps } from "./ordering/handle-message.ts";
import { ERROR_REPLY } from "./ordering/reply.ts";

export type BotDeps = {
  deps: Deps;
  messenger: Messenger;
  updates: UpdateLog;
  restaurantId: string;
};

// never throws: a failed webhook is resent by telegram, and the same order would be handled twice.
// errors are logged, and the customer gets a short apology instead of silence
export async function answer(bot: BotDeps, update: IncomingUpdate): Promise<void> {
  if (!(await bot.updates.markSeen(update.updateId)) || !update.message) {
    return;
  }
  const { chatId, text } = update.message;

  let reply: string;
  try {
    const result = await handleMessage(bot.deps, { restaurantId: bot.restaurantId, chatId, text });
    reply = result.reply;
  } catch (error) {
    console.error(error);
    reply = ERROR_REPLY;
  }

  try {
    await bot.messenger.send(chatId, reply);
  } catch (error) {
    console.error(error);
  }
}
