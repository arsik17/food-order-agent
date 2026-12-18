import type pg from "pg";
import type { Delivery } from "../../domain/restaurant.ts";
import type { ConfirmedOrder, DialogScope, NewOrder, PendingOrder } from "../../ordering/store.ts";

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
      `insert into orders (customer_id, restaurant_id, raw_message,
                           delivery_address, delivery_district, delivery_fee, delivery_minutes)
       values ($1, $2, $3, $4, $5, $6, $7)
       returning id`,
      [
        order.customerId,
        order.restaurantId,
        order.rawMessage,
        order.delivery?.address ?? null,
        order.delivery?.district ?? null,
        order.delivery?.fee ?? null,
        order.delivery?.minutes ?? null,
      ],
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

export async function confirmPendingOrder(
  db: pg.Pool,
  scope: DialogScope,
  since: Date,
): Promise<ConfirmedOrder | null> {
  // one statement: the availability check, the status change and the crm queue entry happen together,
  // so a dish cannot run out between the check and the confirm
  const { rows } = await db.query<ConfirmedOrder>(
    `with pending as (
       select id from orders
       where customer_id = $1 and restaurant_id = $2 and status = 'pending' and created_at > $3
       for update
     ), missing as (
       select m.name
       from order_items i
       join menu_items m on m.id = i.menu_item_id
       where i.order_id in (select id from pending) and not m.is_available
     ), resolved as (
       update orders
       set status = case when exists (select 1 from missing) then 'cancelled' else 'confirmed' end,
           confirmed_at = case when exists (select 1 from missing) then null else now() end
       where id in (select id from pending)
       returning id, status
     ), queued as (
       insert into crm_outbox (order_id)
       select id from resolved where status = 'confirmed'
     )
     select id, coalesce((select array_agg(distinct name) from missing), '{}') as unavailable
     from resolved`,
    [scope.customerId, scope.restaurantId, since],
  );
  return rows[0] ?? null;
}

export async function loadPendingOrder(db: pg.Pool, scope: DialogScope, since: Date): Promise<PendingOrder | null> {
  const { rows } = await db.query<{
    menu_item_id: string | null;
    quantity: number | null;
    removed_ingredients: string[] | null;
    delivery_address: string | null;
    delivery_district: string | null;
    delivery_fee: number | null;
    delivery_minutes: number | null;
  }>(
    `select i.menu_item_id, i.quantity, i.removed_ingredients,
            o.delivery_address, o.delivery_district, o.delivery_fee, o.delivery_minutes
     from orders o
     left join order_items i on i.order_id = o.id
     where o.customer_id = $1 and o.restaurant_id = $2 and o.status = 'pending' and o.created_at > $3
     order by i.id`,
    [scope.customerId, scope.restaurantId, since],
  );
  const [first] = rows;
  if (!first) {
    return null;
  }
  const items = rows.flatMap((row) =>
    row.menu_item_id === null || row.quantity === null
      ? []
      : [
          {
            menu_item_id: row.menu_item_id,
            quantity: row.quantity,
            removed_ingredients: row.removed_ingredients ?? [],
          },
        ],
  );
  // the table allows all four delivery fields or none
  const delivery =
    first.delivery_address === null ||
    first.delivery_district === null ||
    first.delivery_fee === null ||
    first.delivery_minutes === null
      ? null
      : {
          address: first.delivery_address,
          district: first.delivery_district,
          fee: first.delivery_fee,
          minutes: first.delivery_minutes,
        };
  return { items, delivery };
}

export async function setPendingDelivery(
  db: pg.Pool,
  scope: DialogScope,
  since: Date,
  delivery: Delivery,
): Promise<boolean> {
  const result = await db.query(
    `update orders
     set delivery_address = $4, delivery_district = $5, delivery_fee = $6, delivery_minutes = $7
     where customer_id = $1 and restaurant_id = $2 and status = 'pending' and created_at > $3`,
    [scope.customerId, scope.restaurantId, since, delivery.address, delivery.district, delivery.fee, delivery.minutes],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function cancelPendingOrder(db: pg.Pool, scope: DialogScope, since: Date): Promise<string | null> {
  const { rows } = await db.query<{ id: string }>(
    `update orders
     set status = 'cancelled'
     where customer_id = $1 and restaurant_id = $2 and status = 'pending' and created_at > $3
     returning id`,
    [scope.customerId, scope.restaurantId, since],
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
