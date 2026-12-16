import { decideOrder, type Decision } from "../domain/order.ts";
import { extractOrder } from "../extraction/extract-order.ts";
import type { ModelId } from "../llm/models.ts";
import type { LlmProvider } from "../llm/types.ts";
import { FAILED_REPLY, NO_PENDING_ORDER_REPLY, formatReply } from "./reply.ts";
import type { DialogScope, OrderStore } from "./store.ts";

const HISTORY_LIMIT = 10;
// a customer who comes back later starts a new dialog, and an old pending order can no longer be confirmed
const DIALOG_WINDOW_MS = 30 * 60 * 1000;

export class UnknownRestaurantError extends Error {}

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
    throw new UnknownRestaurantError(`restaurant ${message.restaurantId} has no available menu`);
  }
  const customer = await store.findOrCreateCustomer(message.chatId);
  const scope: DialogScope = { customerId: customer.id, restaurantId: message.restaurantId };
  const since = new Date(Date.now() - DIALOG_WINDOW_MS);

  // history is loaded before the new message is saved, so the model does not see it twice
  const history = await store.loadRecentMessages(scope, { since, limit: HISTORY_LIMIT });
  await store.saveMessage(scope, { role: "customer", text: message.text });

  const outcome = await extractOrder(deps.provider, deps.model, menu, message.text, history);
  if (!outcome.ok) {
    await store.logLlmCall({ call: outcome.call, purpose: "extract_order", orderId: null, error: outcome.error });
    await store.saveMessage(scope, { role: "bot", text: FAILED_REPLY });
    return { ok: false, error: outcome.error, reply: FAILED_REPLY };
  }

  const decision = decideOrder(outcome.extraction, menu, customer.allergies);

  let orderId: string | null = null;
  try {
    if (decision.status === "order") {
      orderId = await store.saveOrder({ ...scope, rawMessage: message.text, items: decision.items });
    } else if (decision.status === "confirm") {
      orderId = await store.resolvePendingOrder(scope, "confirmed", since);
    } else if (decision.status === "cancel") {
      orderId = await store.resolvePendingOrder(scope, "cancelled", since);
    } else if (decision.status === "clarify") {
      // the order shown before no longer matches what the customer wants, for example it has their allergen,
      // so a later "yes" must not be able to confirm it
      await store.resolvePendingOrder(scope, "cancelled", since);
    }
  } finally {
    // the call is paid even if saving the order failed
    await store.logLlmCall({ call: outcome.call, purpose: "extract_order", orderId, error: null });
  }

  const nothingToResolve = (decision.status === "confirm" || decision.status === "cancel") && orderId === null;
  const reply = nothingToResolve ? NO_PENDING_ORDER_REPLY : formatReply(decision, menu);
  await store.saveMessage(scope, { role: "bot", text: reply });

  return { ok: true, decision, orderId, reply };
}
