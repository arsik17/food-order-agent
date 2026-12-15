import type { Customer } from "../domain/customer.ts";
import type { MenuItem } from "../domain/menu.ts";
import type { RequestedItem } from "../domain/order.ts";
import type { LlmCall } from "../llm/types.ts";

export type NewOrder = {
  customerId: string;
  restaurantId: string;
  rawMessage: string;
  items: RequestedItem[];
};

export type LlmCallLog = {
  call: LlmCall;
  purpose: "extract_order";
  // null when the call did not end in a saved order
  orderId: string | null;
  error: string | null;
};

// what the ordering service needs from storage. postgres is one way to provide it
export interface OrderStore {
  loadMenu(restaurantId: string): Promise<MenuItem[]>;
  findOrCreateCustomer(telegramChatId: number): Promise<Customer>;
  saveOrder(order: NewOrder): Promise<string>;
  logLlmCall(log: LlmCallLog): Promise<void>;
}
