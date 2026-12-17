import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import type { Outbox } from "./types.ts";
import { startCrmWorker } from "./worker.ts";

beforeEach(() => {
  mock.method(console, "log", () => {});
  mock.method(console, "error", () => {});
});
afterEach(() => {
  mock.restoreAll();
});

const crm = { sendDeal: async () => {} };

test("keeps running after a round fails and stops when asked", async () => {
  let rounds = 0;
  const outbox = {
    claimDue: async () => {
      rounds++;
      if (rounds === 1) {
        throw new Error("db is down");
      }
      return [];
    },
  } as unknown as Outbox;

  const worker = startCrmWorker(outbox, crm, 5);
  await new Promise((resolve) => setTimeout(resolve, 40));
  await worker.stop();
  const afterStop = rounds;
  await new Promise((resolve) => setTimeout(resolve, 20));

  assert.ok(afterStop >= 2, `only ${afterStop} rounds ran`);
  assert.equal(rounds, afterStop);
});

test("stops without waiting out a long pause", async () => {
  const outbox = { claimDue: async () => [] } as unknown as Outbox;
  const worker = startCrmWorker(outbox, crm, 60_000);
  const startedAt = performance.now();
  await worker.stop();
  assert.ok(performance.now() - startedAt < 1_000);
});
