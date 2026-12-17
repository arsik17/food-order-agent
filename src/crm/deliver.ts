import { log } from "../logger.ts";
import type { Crm, Outbox } from "./types.ts";

export const MAX_ATTEMPTS = 8;
const FIRST_RETRY_MS = 5_000;
const LONGEST_RETRY_MS = 60 * 60 * 1000;

// the wait doubles after every failure: 5 s, 10 s, 20 s and so on up to an hour,
// so a crm that is down for a while is not flooded with requests
export function retryDelayMs(attempts: number): number {
  return Math.min(FIRST_RETRY_MS * 2 ** (attempts - 1), LONGEST_RETRY_MS);
}

export async function deliverDue(
  outbox: Outbox,
  crm: Crm,
  now: () => Date = () => new Date(),
  batchSize = 10,
): Promise<{ sent: number; failed: number }> {
  const entries = await outbox.claimDue(batchSize);
  let sent = 0;
  let failed = 0;

  for (const entry of entries) {
    try {
      await crm.sendDeal(await outbox.loadDeal(entry.orderId));
      await outbox.markSent(entry);
      log.info("order sent to crm", { orderId: entry.orderId, attempt: entry.attempts });
      sent++;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const nextAttemptAt =
        entry.attempts >= MAX_ATTEMPTS ? null : new Date(now().getTime() + retryDelayMs(entry.attempts));
      await outbox.markFailed(entry, message, nextAttemptAt);
      // the last attempt is an error someone has to look at, the earlier ones only a warning
      const fields = { orderId: entry.orderId, attempt: entry.attempts, nextAttemptAt };
      if (nextAttemptAt) {
        log.warn("crm did not take the order, will retry", { ...fields, error: message });
      } else {
        log.error("crm did not take the order, giving up", error, fields);
      }
      failed++;
    }
  }
  return { sent, failed };
}
