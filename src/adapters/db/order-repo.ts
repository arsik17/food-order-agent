import type pg from "pg";
import type { DialogScope, NewOrder } from "../../ordering/store.ts";

export async function saveOrder(db: pg.Pool, order: NewOrder): Promise<string> {
  // a transaction lives on one connection, so we take one from the pool instead of db.query
  const client = await db.connect();
  try {
    await client.query("begin");

    await client.query(
      `update orders set status = 'cancelled'
       where customer_id = $1 and restaurant_id = $2 and status = 'pending'`,
      [order.customerId, order.restaurantId],
    );

    const { rows } = await client.query<{ id: string }>(
      `insert into orders (customer_id, restaurant_id, raw_message)
       values ($1, $2, $3)
       returning id`,
      [order.customerId, order.restaurantId, order.rawMessage],
    );
    const [created] = rows;
    if (!created) {
      throw new Error("no order row returned");
    }
    const orderId = created.id;

    for (const item of order.items) {
      // price is copied from the menu right now, so a later price change does not touch this order
      const result = await client.query(
        `insert into order_items (order_id, menu_item_id, quantity, unit_price, removed_ingredients)
         select $1, id, $3, price, $4
         from menu_items
         where id = $2 and restaurant_id = $5`,
        [orderId, item.menu_item_id, item.quantity, item.removed_ingredients, order.restaurantId],
      );
      if (result.rowCount !== 1) {
        throw new Error(`menu item ${item.menu_item_id} not found in ${order.restaurantId}`);
      }
    }

    await client.query("commit");
    return orderId;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

export async function resolvePendingOrder(
  db: pg.Pool,
  scope: DialogScope,
  status: "confirmed" | "cancelled",
  since: Date,
): Promise<string | null> {
  // one statement: the status change and the crm queue entry are saved together or not at all
  const { rows } = await db.query<{ id: string }>(
    `with resolved as (
       update orders
       set status = $3, confirmed_at = case when $3 = 'confirmed' then now() end
       where customer_id = $1 and restaurant_id = $2 and status = 'pending' and created_at > $4
       returning id
     ), queued as (
       insert into crm_outbox (order_id)
       select id from resolved where $3 = 'confirmed'
     )
     select id from resolved`,
    [scope.customerId, scope.restaurantId, status, since],
  );
  return rows[0]?.id ?? null;
}

export async function lastConfirmedAt(db: pg.Pool, scope: DialogScope): Promise<Date | null> {
  const { rows } = await db.query<{ confirmed_at: Date | null }>(
    `select max(confirmed_at) as confirmed_at
     from orders
     where customer_id = $1 and restaurant_id = $2`,
    [scope.customerId, scope.restaurantId],
  );
  return rows[0]?.confirmed_at ?? null;
}
