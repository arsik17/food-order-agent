import type pg from "pg";
import type { Customer } from "../../domain/customer.ts";

// one statement for both cases, so two messages arriving at once cannot create the customer twice.
// "do update" instead of "do nothing", because "do nothing" returns no row for an existing customer
export async function findOrCreateCustomer(db: pg.Pool, telegramChatId: number): Promise<Customer> {
  const { rows } = await db.query<Customer>(
    `insert into customers (telegram_chat_id)
     values ($1)
     on conflict (telegram_chat_id) do update set telegram_chat_id = excluded.telegram_chat_id
     returning id, allergies`,
    [telegramChatId],
  );
  const [customer] = rows;
  if (!customer) {
    throw new Error(`no customer row returned for chat ${telegramChatId}`);
  }
  return customer;
}
