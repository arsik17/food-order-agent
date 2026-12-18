import type pg from "pg";
import type { Deal, Outbox, OutboxEntry } from "../../crm/types.ts";

// how long a claimed entry stays with one worker. if the worker dies, another one takes the entry after this.
// it must outlast a whole batch: 10 deals sent one by one with a 10 s timeout each can take 100 s,
// and a shorter lease would let a second worker take and send the same deal while the first is still busy
const LEASE = "3 minutes";

export function createPgOutbox(db: pg.Pool): Outbox {
  return {
    async claimDue(limit) {
      // skip locked: rows another worker is claiming right now are skipped instead of waited for
      const { rows } = await db.query<{ id: string; order_id: string; attempts: number }>(
        `update crm_outbox set attempts = attempts + 1, locked_until = now() + interval '${LEASE}'
         where id in (
           select id from crm_outbox
           where status = 'pending' and next_attempt_at <= now() and (locked_until is null or locked_until < now())
           order by id
           limit $1
           for update skip locked
         )
         returning id, order_id, attempts`,
        [limit],
      );
      return rows.map((row): OutboxEntry => ({ id: Number(row.id), orderId: row.order_id, attempts: row.attempts }));
    },

    async loadDeal(orderId) {
      // bigint comes back from pg as text, telegram chat ids can be larger than a 32 bit int
      const { rows } = await db.query<Omit<Deal, "telegram_chat_id"> & { telegram_chat_id: string }>(
        `select o.id as order_id, o.restaurant_id, c.telegram_chat_id::text as telegram_chat_id,
                json_agg(json_build_object(
                  'menu_item_id', i.menu_item_id, 'name', m.name, 'quantity', i.quantity,
                  'unit_price', i.unit_price, 'removed_ingredients', i.removed_ingredients
                ) order by i.id) as items,
                json_build_object(
                  'address', o.delivery_address, 'district', o.delivery_district,
                  'fee', o.delivery_fee, 'minutes', o.delivery_minutes
                ) as delivery,
                (sum(i.unit_price * i.quantity) + o.delivery_fee)::int as total,
                'KZT' as currency,
                x.created_at as confirmed_at
         from orders o
         join customers c on c.id = o.customer_id
         join order_items i on i.order_id = o.id
         join menu_items m on m.id = i.menu_item_id
         join crm_outbox x on x.order_id = o.id
         where o.id = $1
         group by o.id, c.telegram_chat_id, x.created_at`,
        [orderId],
      );
      const [deal] = rows;
      if (!deal) {
        throw new Error(`order ${orderId} not found for crm`);
      }
      return {
        ...deal,
        telegram_chat_id: Number(deal.telegram_chat_id),
        confirmed_at: new Date(deal.confirmed_at).toISOString(),
      };
    },

    async markSent(entry) {
      await db.query(
        `with sent as (
           update crm_outbox set status = 'sent', sent_at = now(), locked_until = null, last_error = null
           where id = $1
           returning order_id
         )
         update orders set status = 'sent_to_crm' where id in (select order_id from sent)`,
        [entry.id],
      );
    },

    async markFailed(entry, error, nextAttemptAt) {
      if (nextAttemptAt) {
        await db.query(
          `update crm_outbox set next_attempt_at = $2, last_error = $3, locked_until = null where id = $1`,
          [entry.id, nextAttemptAt, error],
        );
        return;
      }
      await db.query(
        `with failed as (
           update crm_outbox set status = 'failed', last_error = $2, locked_until = null
           where id = $1
           returning order_id
         )
         update orders set status = 'crm_failed' where id in (select order_id from failed)`,
        [entry.id, error],
      );
    },
  };
}
