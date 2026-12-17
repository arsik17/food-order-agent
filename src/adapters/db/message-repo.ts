import type pg from "pg";
import type { DialogMessage } from "../../domain/dialog.ts";
import type { DialogScope, HistoryQuery } from "../../ordering/store.ts";

export async function saveMessage(db: pg.Pool, scope: DialogScope, message: DialogMessage): Promise<void> {
  await db.query(
    `insert into messages (customer_id, restaurant_id, role, text)
     values ($1, $2, $3, $4)`,
    [scope.customerId, scope.restaurantId, message.role, message.text],
  );
}

export async function loadRecentMessages(
  db: pg.Pool,
  scope: DialogScope,
  query: HistoryQuery,
): Promise<DialogMessage[]> {
  // newest first to apply the limit, then flipped back so the model reads the dialog in order
  const { rows } = await db.query<DialogMessage>(
    `select role, text
     from messages
     where customer_id = $1 and restaurant_id = $2 and created_at > $3
     order by created_at desc, id desc
     limit $4`,
    [scope.customerId, scope.restaurantId, query.since, query.limit],
  );
  return rows.reverse();
}

export async function countCustomerMessages(db: pg.Pool, scope: DialogScope, since: Date): Promise<number> {
  const { rows } = await db.query<{ count: number }>(
    `select count(*)::int as count
     from messages
     where customer_id = $1 and restaurant_id = $2 and role = 'customer' and created_at > $3`,
    [scope.customerId, scope.restaurantId, since],
  );
  return rows[0]?.count ?? 0;
}
