import { createWebhookCrm } from "../src/adapters/crm-webhook.ts";
import { createPgOutbox } from "../src/adapters/db/outbox-repo.ts";
import { createDbPool } from "../src/adapters/db/pool.ts";
import { config } from "../src/config.ts";
import { startCrmWorker } from "../src/crm/worker.ts";
import { log } from "../src/logger.ts";

if (!config.CRM_WEBHOOK_URL || !config.CRM_WEBHOOK_SECRET) {
  throw new Error("CRM_WEBHOOK_URL and CRM_WEBHOOK_SECRET must be set");
}

const db = createDbPool(config.DATABASE_URL);
const worker = startCrmWorker(createPgOutbox(db), createWebhookCrm(config.CRM_WEBHOOK_URL, config.CRM_WEBHOOK_SECRET));
log.info("sending confirmed orders to the crm, ctrl+c to stop", { url: config.CRM_WEBHOOK_URL });

// a stop signal lets the current round finish, then the database pool closes
async function stop(): Promise<void> {
  await worker.stop();
  await db.end();
  log.info("stopped");
}
process.once("SIGTERM", stop);
process.once("SIGINT", stop);
