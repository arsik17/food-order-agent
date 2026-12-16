import type { IncomingText, Messenger } from "./messaging/messenger.ts";
import { handleMessage, type Deps } from "./ordering/handle-message.ts";
import { ERROR_REPLY } from "./ordering/reply.ts";

// the customer always gets an answer. an error is logged here instead of being thrown further,
// because telegram resends a webhook that failed, and the same message would be handled twice
export async function answer(deps: Deps, messenger: Messenger, restaurantId: string, message: IncomingText): Promise<void> {
  let reply: string;
  try {
    const result = await handleMessage(deps, { restaurantId, chatId: message.chatId, text: message.text });
    reply = result.reply;
  } catch (error) {
    console.error(error);
    reply = ERROR_REPLY;
  }
  await messenger.send(message.chatId, reply);
}
