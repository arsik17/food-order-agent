import type pg from "pg";
import type { OrderStore } from "../../ordering/store.ts";
import { findOrCreateCustomer } from "./customer-repo.ts";
import { logLlmCall } from "./llm-call-repo.ts";
import { loadMenu } from "./menu-repo.ts";
import { saveOrder } from "./order-repo.ts";

export function createPgStore(db: pg.Pool): OrderStore {
  return {
    loadMenu: (restaurantId) => loadMenu(db, restaurantId),
    findOrCreateCustomer: (telegramChatId) => findOrCreateCustomer(db, telegramChatId),
    saveOrder: (order) => saveOrder(db, order),
    logLlmCall: (log) => logLlmCall(db, log),
  };
}
