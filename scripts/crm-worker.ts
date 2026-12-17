import pg from "pg";
import { createWebhookCrm } from "../src/adapters/crm-webhook.ts";
import { createPgOutbox } from "../src/adapters/db/outbox-repo.ts";
import { config } from "../src/config.ts";
import { deliverDue } from "../src/crm/deliver.ts";
import { log } from "../src/logger.ts";

const INTERVAL_MS = 3_000;

if (!config.CRM_WEBHOOK_URL || !config.CRM_WEBHOOK_SECRET) {
  throw new Error("CRM_WEBHOOK_URL and CRM_WEBHOOK_SECRET must be set");
}

const db = new pg.Pool({ connectionString: config.DATABASE_URL });
const outbox = createPgOutbox(db);
const crm = createWebhookCrm(config.CRM_WEBHOOK_URL, config.CRM_WEBHOOK_SECRET);
log.info("sending confirmed orders to the crm, ctrl+c to stop", { url: config.CRM_WEBHOOK_URL });

// a stop signal lets the current batch finish, then the loop ends
let stopping = false;
process.once("SIGTERM", () => {
  stopping = true;
});
process.once("SIGINT", () => {
  stopping = true;
});

while (!stopping) {
  await deliverDue(outbox, crm);
  await new Promise((resolve) => setTimeout(resolve, INTERVAL_MS));
}

await db.end();
log.info("stopped");
