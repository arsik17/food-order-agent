import { decideOrder, type Decision } from "../domain/order.ts";
import { extractOrder } from "../extraction/extract-order.ts";
import type { ModelId } from "../llm/models.ts";
import type { LlmProvider } from "../llm/types.ts";
import { FAILED_REPLY, formatReply } from "./reply.ts";
import type { OrderStore } from "./store.ts";

export type Deps = {
  store: OrderStore;
  provider: LlmProvider;
  model: ModelId;
};

export type IncomingMessage = {
  restaurantId: string;
  chatId: number;
  text: string;
};

export type MessageResult =
  | { ok: true; decision: Decision; orderId: string | null; reply: string }
  | { ok: false; error: string; reply: string };

export async function handleMessage(deps: Deps, message: IncomingMessage): Promise<MessageResult> {
  const { store } = deps;

  const menu = await store.loadMenu(message.restaurantId);
  if (menu.length === 0) {
    throw new Error(`restaurant ${message.restaurantId} has no available menu`);
  }
  const customer = await store.findOrCreateCustomer(message.chatId);

  const outcome = await extractOrder(deps.provider, deps.model, menu, message.text);
  if (!outcome.ok) {
    await store.logLlmCall({ call: outcome.call, purpose: "extract_order", orderId: null, error: outcome.error });
    return { ok: false, error: outcome.error, reply: FAILED_REPLY };
  }

  const decision = decideOrder(outcome.extraction, menu, customer.allergies);

  let orderId: string | null = null;
  try {
    if (decision.status === "order") {
      orderId = await store.saveOrder({
        customerId: customer.id,
        restaurantId: message.restaurantId,
        rawMessage: message.text,
        items: decision.items,
      });
    }
  } finally {
    // the call is paid even if saving the order failed
    await store.logLlmCall({ call: outcome.call, purpose: "extract_order", orderId, error: null });
  }

  return { ok: true, decision, orderId, reply: formatReply(decision, menu) };
}
