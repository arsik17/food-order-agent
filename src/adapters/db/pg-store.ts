import type pg from "pg";
import type { OrderStore } from "../../ordering/store.ts";
import { findOrCreateCustomer } from "./customer-repo.ts";
import { costSince, logLlmCall } from "./llm-call-repo.ts";
import { loadMenu } from "./menu-repo.ts";
import { countCustomerMessages, loadRecentMessages, saveMessage } from "./message-repo.ts";
import {
  cancelPendingOrder,
  confirmPendingOrder,
  lastConfirmedAt,
  loadPendingOrder,
  saveOrder,
  setPendingDelivery,
} from "./order-repo.ts";
import { latestOrder, loadRestaurantInfo } from "./restaurant-repo.ts";

export function createPgStore(db: pg.Pool): OrderStore {
  return {
    loadMenu: (restaurantId) => loadMenu(db, restaurantId),
    findOrCreateCustomer: (telegramChatId) => findOrCreateCustomer(db, telegramChatId),
    saveMessage: (scope, message) => saveMessage(db, scope, message),
    loadRecentMessages: (scope, query) => loadRecentMessages(db, scope, query),
    countCustomerMessages: (scope, since) => countCustomerMessages(db, scope, since),
    saveOrder: (order) => saveOrder(db, order),
    confirmPendingOrder: (scope, since) => confirmPendingOrder(db, scope, since),
    cancelPendingOrder: (scope, since) => cancelPendingOrder(db, scope, since),
    loadPendingOrder: (scope, since) => loadPendingOrder(db, scope, since),
    setPendingDelivery: (scope, since, delivery) => setPendingDelivery(db, scope, since, delivery),
    lastConfirmedAt: (scope) => lastConfirmedAt(db, scope),
    logLlmCall: (log) => logLlmCall(db, log),
    costSince: (since) => costSince(db, since),
    loadRestaurantInfo: (restaurantId) => loadRestaurantInfo(db, restaurantId),
    latestOrder: (scope) => latestOrder(db, scope),
  };
}
