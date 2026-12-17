import type pg from "pg";
import type { OrderStore } from "../../ordering/store.ts";
import { findOrCreateCustomer } from "./customer-repo.ts";
import { logLlmCall } from "./llm-call-repo.ts";
import { loadMenu } from "./menu-repo.ts";
import { loadRecentMessages, saveMessage } from "./message-repo.ts";
import { lastConfirmedAt, resolvePendingOrder, saveOrder } from "./order-repo.ts";
import { latestOrder, loadRestaurantInfo } from "./restaurant-repo.ts";

export function createPgStore(db: pg.Pool): OrderStore {
  return {
    loadMenu: (restaurantId) => loadMenu(db, restaurantId),
    findOrCreateCustomer: (telegramChatId) => findOrCreateCustomer(db, telegramChatId),
    saveMessage: (scope, message) => saveMessage(db, scope, message),
    loadRecentMessages: (scope, query) => loadRecentMessages(db, scope, query),
    saveOrder: (order) => saveOrder(db, order),
    resolvePendingOrder: (scope, status, since) => resolvePendingOrder(db, scope, status, since),
    lastConfirmedAt: (scope) => lastConfirmedAt(db, scope),
    logLlmCall: (log) => logLlmCall(db, log),
    loadRestaurantInfo: (restaurantId) => loadRestaurantInfo(db, restaurantId),
    latestOrder: (scope) => latestOrder(db, scope),
  };
}
