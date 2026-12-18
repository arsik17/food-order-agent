import { randomInt } from "node:crypto";
import pg from "pg";
import type { DialogScope } from "../../ordering/store.ts";
import { findOrCreateCustomer } from "./customer-repo.ts";

// integration tests run against a real postgres with the migrations and the seed, the local supabase or the one
// ci starts. they write their own rows under a new customer each time, so they can run on a database in use
export function testDb(): pg.Pool {
  const url = process.env.DATABASE_URL;
  if (!url) {
    throw new Error("DATABASE_URL is not set, start supabase and run npm run test:db");
  }
  return new pg.Pool({ connectionString: url });
}

export function randomChatId(): number {
  return randomInt(1_000_000_000, 281_474_976_710_655);
}

export async function newScope(db: pg.Pool, restaurantId = "demo-almaty"): Promise<DialogScope> {
  const customer = await findOrCreateCustomer(db, randomChatId());
  return { customerId: customer.id, restaurantId };
}

export const item = (id: string, quantity = 1, removed: string[] = []) => ({
  menu_item_id: id,
  quantity,
  removed_ingredients: removed,
});

export const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

export const delivery = { address: "Абая 10", district: "Медеуский", fee: 500, minutes: 45 };
