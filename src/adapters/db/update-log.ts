import type pg from "pg";
import type { UpdateLog } from "../../messaging/messenger.ts";

export function createPgUpdateLog(db: pg.Pool, channel: string): UpdateLog {
  return {
    async markSeen(updateId) {
      // one statement, so two deliveries of the same update arriving at once cannot both win
      const { rowCount } = await db.query(
        `insert into processed_updates (channel, update_id) values ($1, $2)
         on conflict do nothing`,
        [channel, updateId],
      );
      return rowCount === 1;
    },
  };
}
