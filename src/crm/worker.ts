import { log } from "../logger.ts";
import { deliverDue } from "./deliver.ts";
import type { Crm, Outbox } from "./types.ts";

const INTERVAL_MS = 3_000;

// sends due orders every few seconds until stopped. the same loop runs as its own process (npm run crm:worker)
// or inside the web server on a host that gives one process
export function startCrmWorker(outbox: Outbox, crm: Crm, intervalMs = INTERVAL_MS): { stop(): Promise<void> } {
  let stopping = false;
  let wake: (() => void) | null = null;

  const loop = (async () => {
    while (!stopping) {
      try {
        await deliverDue(outbox, crm);
      } catch (error) {
        // a database that is down for a moment must not end the loop: the next round tries again
        log.error("crm delivery round failed", error);
      }
      // stop may have been asked during the round, before there was a pause to cut short
      if (stopping) {
        break;
      }
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, intervalMs);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
  })();

  return {
    // lets the current round finish, then ends the loop without waiting out the pause
    async stop() {
      stopping = true;
      wake?.();
      await loop;
    },
  };
}
