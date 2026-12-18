// a stand-in for a real crm: it checks that a deal comes from the bot and keeps each one once.
// it runs on deno in supabase, apart from the bot, so the outbox really sends over the network
import postgres from "npm:postgres@3";
import { handleDeal } from "./handler.ts";

const secret = Deno.env.get("CRM_WEBHOOK_SECRET");
const dbUrl = Deno.env.get("SUPABASE_DB_URL");
if (!secret || !dbUrl) {
  throw new Error("CRM_WEBHOOK_SECRET and SUPABASE_DB_URL are required");
}
const sql = postgres(dbUrl, { prepare: false, max: 1 });

Deno.serve((request) =>
  handleDeal(request, secret, {
    // the driver turns the value into json itself; a string given here would be saved as one json string
    async save(key, deal) {
      const rows = await sql`
        insert into crm.deals (idempotency_key, payload) values (${key}, ${sql.json(deal as postgres.JSONValue)})
        on conflict do nothing
        returning idempotency_key`;
      return rows.length === 1;
    },
  }),
);
