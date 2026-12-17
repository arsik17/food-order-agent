import { createTelegramClient } from "../src/adapters/telegram.ts";
import { config } from "../src/config.ts";
import { log } from "../src/logger.ts";

// npm run telegram:webhook -- https://your-host/telegram   points the bot at the deployed server
// npm run telegram:webhook -- --delete                     turns it off, so npm run telegram:poll works again
const [target] = process.argv.slice(2);
if (!target) {
  throw new Error("usage: npm run telegram:webhook -- https://your-host/telegram, or -- --delete");
}
if (!config.TELEGRAM_BOT_TOKEN) {
  throw new Error("TELEGRAM_BOT_TOKEN is not set");
}
const telegram = createTelegramClient(config.TELEGRAM_BOT_TOKEN);

if (target === "--delete") {
  await telegram.deleteWebhook();
  log.info("webhook deleted");
} else {
  // telegram only calls https addresses, and the server refuses calls without the secret
  if (!target.startsWith("https://")) {
    throw new Error("the webhook address must start with https://");
  }
  if (!config.TELEGRAM_WEBHOOK_SECRET) {
    throw new Error("TELEGRAM_WEBHOOK_SECRET is not set, make one with: openssl rand -hex 32");
  }
  await telegram.setWebhook(target, config.TELEGRAM_WEBHOOK_SECRET);
  log.info("webhook set", { url: target });
}
