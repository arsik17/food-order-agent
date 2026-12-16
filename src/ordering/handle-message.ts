import { buildAgentSystem } from "../agent/prompt.ts";
import { runAgent } from "../agent/run-agent.ts";
import { createTools } from "../agent/tools.ts";
import type { DialogMessage } from "../domain/dialog.ts";
import type { MenuItem } from "../domain/menu.ts";
import { type Decision, decideOrder } from "../domain/order.ts";
import { extractOrder } from "../extraction/extract-order.ts";
import type { ModelId } from "../llm/models.ts";
import type { LlmProvider } from "../llm/types.ts";
import { FAILED_REPLY, formatReply, NO_PENDING_ORDER_REPLY, TOO_LONG_REPLY } from "./reply.ts";
import type { DialogScope, OrderStore } from "./store.ts";

// questions and agent answers share the history with the order, so it has room for a few of them
const HISTORY_LIMIT = 20;
// a question needs one or two tools, so five model calls leave room without letting a stuck agent run on
const AGENT_MAX_STEPS = 5;
// a real order fits in a few hundred characters. a longer text costs money and gives a prompt injection more room
export const MAX_MESSAGE_LENGTH = 1000;
// a customer who comes back later starts a new dialog, and an old pending order can no longer be confirmed
const DIALOG_WINDOW_MS = 30 * 60 * 1000;

export class UnknownRestaurantError extends Error {}

export type Deps = {
  store: OrderStore;
  provider: LlmProvider;
  model: ModelId;
  fallback?: { provider: LlmProvider; model: ModelId };
};

export type IncomingMessage = {
  restaurantId: string;
  chatId: number;
  text: string;
};

export type MessageResult =
  { ok: true; decision: Decision; orderId: string | null; reply: string } | { ok: false; error: string; reply: string };

export async function handleMessage(deps: Deps, message: IncomingMessage): Promise<MessageResult> {
  const { store } = deps;

  if (message.text.length > MAX_MESSAGE_LENGTH) {
    return { ok: false, error: "message is too long", reply: TOO_LONG_REPLY };
  }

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

  const outcome = await extractWithFallback(deps, menu, message.text, history);
  if (!outcome.ok) {
    await store.logLlmCall({ call: outcome.call, purpose: "extract_order", orderId: null, error: outcome.error });
    await store.saveMessage(scope, { role: "bot", text: FAILED_REPLY });
    return { ok: false, error: outcome.error, reply: FAILED_REPLY };
  }

  const decision = decideOrder(outcome.extraction, menu, customer.allergies);

  // a question, a greeting or thanks changes nothing in the order: the pending one keeps waiting for its "yes".
  // the agent answers them, because it sees the conversation and a fixed text cannot fit every moment of it
  if (decision.status === "question" || decision.status === "not_order") {
    await store.logLlmCall({ call: outcome.call, purpose: "extract_order", orderId: null, error: null });
    const reply = await answerQuestion(deps, scope, history, message.text);
    await store.saveMessage(scope, { role: "bot", text: reply });
    return { ok: true, decision, orderId: null, reply };
  }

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
  let reply = nothingToResolve ? NO_PENDING_ORDER_REPLY : formatReply(decision, menu);
  // "да, а сколько ждать?" confirms first, then the question gets its answer in the same reply
  if (decision.status === "confirm" && decision.has_question) {
    reply = `${reply}\n\n${await answerQuestion(deps, scope, history, message.text)}`;
  }
  await store.saveMessage(scope, { role: "bot", text: reply });

  return { ok: true, decision, orderId, reply };
}

// only a failed call goes to the fallback: timeouts, network errors, a provider that is down.
// a bad answer is a normal result that comes back as ok: false and is not retried with another model
async function extractWithFallback(deps: Deps, menu: MenuItem[], text: string, history: DialogMessage[]) {
  try {
    return await extractOrder(deps.provider, deps.model, menu, text, history);
  } catch (error) {
    if (!deps.fallback) {
      throw error;
    }
    console.error(`${deps.model} failed, trying ${deps.fallback.model}`, error);
    return extractOrder(deps.fallback.provider, deps.fallback.model, menu, text, history);
  }
}

async function answerQuestion(deps: Deps, scope: DialogScope, history: DialogMessage[], text: string): Promise<string> {
  const info = await deps.store.loadRestaurantInfo(scope.restaurantId);
  const run = await runAgent({
    provider: deps.provider,
    model: deps.model,
    system: buildAgentSystem(info.name),
    history,
    question: text,
    tools: createTools(deps.store, scope),
    maxSteps: AGENT_MAX_STEPS,
  });
  for (const call of run.calls) {
    await deps.store.logLlmCall({ call, purpose: "answer_question", orderId: null, error: null });
  }
  return run.reply;
}
