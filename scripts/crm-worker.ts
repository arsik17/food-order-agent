import pg from "pg";
import { createWebhookCrm } from "../src/adapters/crm-webhook.ts";
import { createPgOutbox } from "../src/adapters/db/outbox-repo.ts";
import { config } from "../src/config.ts";
import { deliverDue } from "../src/crm/deliver.ts";

const INTERVAL_MS = 3_000;

if (!config.CRM_WEBHOOK_URL || !config.CRM_WEBHOOK_SECRET) {
  throw new Error("CRM_WEBHOOK_URL and CRM_WEBHOOK_SECRET must be set");
}

const db = new pg.Pool({ connectionString: config.DATABASE_URL });
const outbox = createPgOutbox(db);
const crm = createWebhookCrm(config.CRM_WEBHOOK_URL, config.CRM_WEBHOOK_SECRET);
console.log(`sending confirmed orders to ${config.CRM_WEBHOOK_URL}, ctrl+c to stop`);

for (;;) {
  const { sent, failed } = await deliverDue(outbox, crm);
  if (sent + failed > 0) {
    console.log(`sent ${sent}, failed ${failed}`);
  }
  await new Promise((resolve) => setTimeout(resolve, INTERVAL_MS));
}
