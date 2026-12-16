import { createTelegramClient } from "../src/adapters/telegram.ts";
import { createApp } from "../src/app.ts";
import { answer } from "../src/bot.ts";
import { config } from "../src/config.ts";

// local development: asks telegram for new messages instead of waiting for a webhook,
// so no public https address is needed. telegram refuses this while a webhook is set
if (!config.TELEGRAM_BOT_TOKEN) {
  throw new Error("TELEGRAM_BOT_TOKEN is not set");
}

const telegram = createTelegramClient(config.TELEGRAM_BOT_TOKEN);
const { deps, updates: seen } = createApp();
console.log(`polling telegram for ${config.TELEGRAM_RESTAURANT_ID}, ctrl+c to stop`);

let offset = 0;
for (;;) {
  // telegram holds the request open up to 30 seconds and answers as soon as a message comes
  const updates = await telegram.getUpdates(offset, 30);
  for (const update of updates) {
    // the next request with a higher offset tells telegram this update is handled
    offset = update.updateId + 1;
    if (update.message) {
      console.log(`${update.message.chatId}: ${update.message.text}`);
    }
    await answer({ deps, messenger: telegram, updates: seen, restaurantId: config.TELEGRAM_RESTAURANT_ID }, update);
  }
}
