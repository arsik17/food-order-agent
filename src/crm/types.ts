// a confirmed order in the shape the crm gets it. prices are the ones saved at order time
export type Deal = {
  order_id: string;
  restaurant_id: string;
  telegram_chat_id: number;
  items: {
    menu_item_id: string;
    name: string;
    quantity: number;
    unit_price: number;
    removed_ingredients: string[];
  }[];
  delivery: { address: string; district: string; fee: number; minutes: number };
  // the dishes and the delivery together
  total: number;
  currency: "KZT";
  confirmed_at: string;
};

// a webhook is one way to reach a crm. amocrm or bitrix24 would be other adapters behind the same interface
export interface Crm {
  // throws when the crm did not accept the deal, so the caller can try again later
  sendDeal(deal: Deal): Promise<void>;
}

export type OutboxEntry = {
  id: number;
  orderId: string;
  // counts the attempt that is about to happen
  attempts: number;
};

export interface Outbox {
  // takes due entries and holds them for this worker for a while
  claimDue(limit: number): Promise<OutboxEntry[]>;
  loadDeal(orderId: string): Promise<Deal>;
  markSent(entry: OutboxEntry): Promise<void>;
  // nextAttemptAt null means no more attempts: the entry and its order are marked failed
  markFailed(entry: OutboxEntry, error: string, nextAttemptAt: Date | null): Promise<void>;
}
