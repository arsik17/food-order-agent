import type { AgentData } from "../agent/tools.ts";
import type { Customer } from "../domain/customer.ts";
import type { DialogMessage } from "../domain/dialog.ts";
import type { MenuItem } from "../domain/menu.ts";
import type { RequestedItem } from "../domain/order.ts";
import type { LlmCall } from "../llm/types.ts";

// one customer talking to one restaurant
export type DialogScope = {
  customerId: string;
  restaurantId: string;
};

export type HistoryQuery = {
  since: Date;
  limit: number;
};

export type NewOrder = {
  customerId: string;
  restaurantId: string;
  rawMessage: string;
  items: RequestedItem[];
};

export type ConfirmedOrder = {
  id: string;
  // names of the dishes that are no longer available. not empty means the order was cancelled
  unavailable: string[];
};

export type LlmCallLog = {
  call: LlmCall;
  purpose: "extract_order" | "answer_question" | "search_menu";
  // null when the call did not end in a saved order
  orderId: string | null;
  error: string | null;
};

// what the ordering service needs from storage. postgres is one way to provide it
// the agent's read-only methods come from AgentData, so its tools read the same store as the order flow
export interface OrderStore extends AgentData {
  loadMenu(restaurantId: string): Promise<MenuItem[]>;
  findOrCreateCustomer(telegramChatId: number): Promise<Customer>;
  saveMessage(scope: DialogScope, message: DialogMessage): Promise<void>;
  loadRecentMessages(scope: DialogScope, query: HistoryQuery): Promise<DialogMessage[]>;
  countCustomerMessages(scope: DialogScope, since: Date): Promise<number>;
  // saves the order as pending and cancels the pending one it replaces
  saveOrder(order: NewOrder): Promise<string>;
  // confirms the pending order and queues it for the crm. if a dish of it ran out since it was shown,
  // the order is cancelled instead and those dishes come back. null when there was no pending order
  confirmPendingOrder(scope: DialogScope, since: Date): Promise<ConfirmedOrder | null>;
  // the items of the order waiting for a "yes", null when there is none
  loadPendingItems(scope: DialogScope, since: Date): Promise<RequestedItem[] | null>;
  // returns the id of the pending order it cancelled, or null when there was none
  cancelPendingOrder(scope: DialogScope, since: Date): Promise<string | null>;
  // when the customer last confirmed an order here, null if never
  lastConfirmedAt(scope: DialogScope): Promise<Date | null>;
  logLlmCall(log: LlmCallLog): Promise<void>;
  // what all model calls cost since this moment, in dollars
  costSince(since: Date): Promise<number>;
}
