import type pg from "pg";
import type { AgentData, OrderSummary } from "../../agent/tools.ts";
import type { RestaurantInfo } from "../../domain/restaurant.ts";
import type { DialogScope } from "../../ordering/store.ts";
import { loadMenu } from "./menu-repo.ts";

export async function loadRestaurantInfo(db: pg.Pool, restaurantId: string): Promise<RestaurantInfo> {
  const { rows } = await db.query<RestaurantInfo>(
    `select r.id, r.name, r.phone, r.timezone,
            to_char(r.opens_at, 'HH24:MI') as opens_at, to_char(r.closes_at, 'HH24:MI') as closes_at,
            r.min_order, r.payment_methods,
            coalesce(json_agg(json_build_object('district', z.district, 'minutes', z.minutes, 'fee', z.fee)
                       order by z.minutes) filter (where z.district is not null), '[]') as delivery_zones
     from restaurants r
     left join delivery_zones z on z.restaurant_id = r.id
     where r.id = $1
     group by r.id`,
    [restaurantId],
  );
  const [info] = rows;
  if (!info) {
    throw new Error(`restaurant ${restaurantId} not found`);
  }
  return info;
}

export async function latestOrder(db: pg.Pool, scope: DialogScope): Promise<OrderSummary | null> {
  const { rows } = await db.query<OrderSummary>(
    `select o.status, o.created_at::text as created_at,
            json_agg(json_build_object('name', m.name, 'quantity', i.quantity) order by i.id) as items,
            sum(i.unit_price * i.quantity)::int as total
     from orders o
     join order_items i on i.order_id = o.id
     join menu_items m on m.id = i.menu_item_id
     where o.id = (
       select id from orders
       where customer_id = $1 and restaurant_id = $2 and status <> 'cancelled'
       order by created_at desc
       limit 1
     )
     group by o.id`,
    [scope.customerId, scope.restaurantId],
  );
  return rows[0] ?? null;
}

export function createPgAgentData(db: pg.Pool): AgentData {
  return {
    loadMenu: (restaurantId) => loadMenu(db, restaurantId),
    loadRestaurantInfo: (restaurantId) => loadRestaurantInfo(db, restaurantId),
    latestOrder: (scope) => latestOrder(db, scope),
  };
}
