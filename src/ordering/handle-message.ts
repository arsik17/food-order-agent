import { buildAgentSystem } from "../agent/prompt.ts";
import { runAgent } from "../agent/run-agent.ts";
import { createTools } from "../agent/tools.ts";
import { isAcceptableAddress } from "../clean-text.ts";
import type { DialogMessage } from "../domain/dialog.ts";
import type { MenuItem } from "../domain/menu.ts";
import { type Decision, decideOrder, orderTotal, tooManyPortions } from "../domain/order.ts";
import { type Delivery, deliveryTo, isOpen, type RestaurantInfo } from "../domain/restaurant.ts";
import { extractOrder } from "../extraction/extract-order.ts";
import { LlmCallError } from "../llm/call.ts";
import { EMBEDDING_MODEL } from "../llm/embeddings.ts";
import type { ModelId } from "../llm/models.ts";
import type { LlmProvider } from "../llm/types.ts";
import { addLogContext, log } from "../logger.ts";
import { type MenuSearch, type SearchQuery, searchQueries, selectMenu } from "../retrieval/menu-search.ts";
import {
  ADDRESS_BEFORE_ORDER_REPLY,
  ADDRESS_REFUSED_REPLY,
  ALLERGY_QUESTION,
  askAddressReply,
  belowMinimumReply,
  changeLines,
  closedReply,
  FAILED_REPLY,
  formatReply,
  NO_PENDING_ORDER_REPLY,
  PAUSED_REPLY,
  QUESTION_FAILED_REPLY,
  TOO_LONG_REPLY,
  TOO_MANY_MESSAGES_REPLY,
  TOO_MANY_TODAY_REPLY,
  tooManyPortionsReply,
  unavailableReply,
  unknownDistrictReply,
} from "./reply.ts";
import type { DialogScope, LlmCallLog, OrderStore, PendingOrder } from "./store.ts";

// a dialog ends with a confirmed order, so this is only a cap on the cost of a very long one
const HISTORY_LIMIT = 50;
// a question needs one or two tools, so five model calls leave room without letting a stuck agent run on
const AGENT_MAX_STEPS = 5;
// a real order fits in a few hundred characters. a longer text costs money and gives a prompt injection more room
export const MAX_MESSAGE_LENGTH = 1000;
// a customer who comes back later starts a new dialog, and an old pending order can no longer be confirmed
const DIALOG_WINDOW_MS = 30 * 60 * 1000;
// a menu up to this size goes into the prompt whole and is cached. a larger one is searched first.
// measured on 250 dishes: accuracy is the same either way, search costs 6% more with a warm cache and
// 43% less with a cold one, as in a quiet restaurant where the 5 minute cache runs out between orders
export const FULL_MENU_LIMIT = 100;
// every message is a paid model call, so one chat cannot send more than this in a minute.
// the count is in the database, so it holds for several server instances too
export const MESSAGES_PER_MINUTE = 10;
// an order takes 8 to 10 messages. with every answer capped, this also caps what one chat can spend in a day,
// so one person cannot use up the daily budget of every customer
export const MESSAGES_PER_DAY = 60;
const DAY_MS = 24 * 60 * 60 * 1000;

export class UnknownRestaurantError extends Error {}

export type Deps = {
  store: OrderStore;
  provider: LlmProvider;
  model: ModelId;
  fallback?: { provider: LlmProvider; model: ModelId };
  // without it every menu goes into the prompt whole
  menuSearch?: MenuSearch;
  // the most all model calls may cost in 24 hours. a public bot without it is an open wallet
  dailyBudgetUsd?: number;
  // the clock for opening hours, fixed in tests
  now?: () => Date;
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
  if (deps.dailyBudgetUsd !== undefined) {
    const spent = await store.costSince(new Date(Date.now() - DAY_MS));
    if (spent >= deps.dailyBudgetUsd) {
      log.warn("daily budget is spent, not calling the model", { spent, budget: deps.dailyBudgetUsd });
      return { ok: false, error: "daily budget is spent", reply: PAUSED_REPLY };
    }
  }

  const menu = await store.loadMenu(message.restaurantId);
  if (menu.length === 0) {
    throw new UnknownRestaurantError(`restaurant ${message.restaurantId} has no available menu`);
  }
  const customer = await store.findOrCreateCustomer(message.chatId);
  const scope: DialogScope = { customerId: customer.id, restaurantId: message.restaurantId };
  addLogContext({ customerId: customer.id });
  // a refused message is not saved, so a chat that keeps sending is let through again a minute after it stops
  if ((await store.countCustomerMessages(scope, new Date(Date.now() - DAY_MS))) >= MESSAGES_PER_DAY) {
    return { ok: false, error: "daily message limit", reply: TOO_MANY_TODAY_REPLY };
  }
  if ((await store.countCustomerMessages(scope, new Date(Date.now() - 60_000))) >= MESSAGES_PER_MINUTE) {
    return { ok: false, error: "too many messages", reply: TOO_MANY_MESSAGES_REPLY };
  }
  const since = new Date(Date.now() - DIALOG_WINDOW_MS);
  // a confirmed order is done: the model must not see it again and put its dishes into the next order
  const confirmedAt = await store.lastConfirmedAt(scope);
  const dialogStart = confirmedAt && confirmedAt > since ? confirmedAt : since;

  // history is loaded before the new message is saved, so the model does not see it twice
  const history = await store.loadRecentMessages(scope, { since: dialogStart, limit: HISTORY_LIMIT });
  await store.saveMessage(scope, { role: "customer", text: message.text });

  const info = await store.loadRestaurantInfo(scope.restaurantId);
  const districts = info.delivery_zones.map((zone) => zone.district);
  const shown = await menuForModel(deps, scope, menu, history, message.text);
  const outcome = await withFallback(deps, scope, "extract_order", (provider, model) =>
    extractOrder(provider, model, {
      menu,
      districts,
      message: message.text,
      history,
      ...(shown && { foundDishes: shown }),
    }),
  );
  if (!outcome.ok) {
    await store.logLlmCall({
      customerId: scope.customerId,
      call: outcome.call,
      purpose: "extract_order",
      orderId: null,
      error: outcome.error,
    });
    await store.saveMessage(scope, { role: "bot", text: FAILED_REPLY });
    return { ok: false, error: outcome.error, reply: FAILED_REPLY };
  }

  const decision = decideOrder(outcome.extraction, menu, customer.allergies);

  // a question, a greeting or thanks changes nothing in the order: the pending one keeps waiting for its "yes".
  // the agent answers them, because it sees the conversation and a fixed text cannot fit every moment of it
  if (decision.status === "question" || decision.status === "not_order") {
    await store.logLlmCall({
      customerId: scope.customerId,
      call: outcome.call,
      purpose: "extract_order",
      orderId: null,
      error: null,
    });
    const reply = await answerQuestion(deps, scope, info, menu, history, message.text);
    await store.saveMessage(scope, { role: "bot", text: reply });
    return { ok: true, decision, orderId: null, reply };
  }

  // an order outside opening hours would reach the crm at night, so it is neither saved nor confirmed
  if (decision.status === "order" || decision.status === "confirm") {
    if (!isOpen(info, (deps.now ?? (() => new Date()))())) {
      await store.logLlmCall({
        customerId: scope.customerId,
        call: outcome.call,
        purpose: "extract_order",
        orderId: null,
        error: null,
      });
      const reply = closedReply(info);
      await store.saveMessage(scope, { role: "bot", text: reply });
      return { ok: true, decision, orderId: null, reply };
    }
    if (decision.status === "order" && tooManyPortions(decision.items).length > 0) {
      await store.cancelPendingOrder(scope, since);
      await store.logLlmCall({
        customerId: scope.customerId,
        call: outcome.call,
        purpose: "extract_order",
        orderId: null,
        error: null,
      });
      const reply = tooManyPortionsReply(tooManyPortions(decision.items), menu, info.phone);
      await store.saveMessage(scope, { role: "bot", text: reply });
      return { ok: true, decision, orderId: null, reply };
    }
    // an order under the minimum is not saved, so a "yes" cannot confirm it before something is added.
    // the order shown before it no longer matches what the customer wants, so it is cancelled
    if (decision.status === "order" && orderTotal(decision.items, menu) < info.min_order) {
      await store.cancelPendingOrder(scope, since);
      await store.logLlmCall({
        customerId: scope.customerId,
        call: outcome.call,
        purpose: "extract_order",
        orderId: null,
        error: null,
      });
      const reply = belowMinimumReply(decision.items, menu, info.min_order);
      await store.saveMessage(scope, { role: "bot", text: reply });
      return { ok: true, decision, orderId: null, reply };
    }
  }

  let orderId: string | null = null;
  let unavailable: string[] = [];
  let pending: PendingOrder | null = null;
  // the delivery of the address in this message, null when there is none or its district has no zone
  let delivery: Delivery | null = null;
  try {
    if (decision.status === "order") {
      pending = await store.loadPendingOrder(scope, since);
      // a changed order keeps the address given for the one it replaces
      orderId = await store.saveOrder({
        ...scope,
        rawMessage: message.text,
        items: decision.items,
        delivery: pending?.delivery ?? null,
      });
    } else if (decision.status === "confirm") {
      pending = await store.loadPendingOrder(scope, since);
      // without an address there is nowhere to deliver, so the "yes" waits for one
      if (pending?.delivery) {
        const confirmed = await store.confirmPendingOrder(scope, since);
        orderId = confirmed?.id ?? null;
        unavailable = confirmed?.unavailable ?? [];
      }
    } else if (decision.status === "address") {
      pending = await store.loadPendingOrder(scope, since);
      delivery = isAcceptableAddress(decision.address) ? deliveryTo(info, decision.address, decision.district) : null;
      if (pending && delivery) {
        await store.setPendingDelivery(scope, since, delivery);
      }
    } else if (decision.status === "cancel") {
      orderId = await store.cancelPendingOrder(scope, since);
    } else if (decision.status === "clarify") {
      // the order shown before no longer matches what the customer wants, for example it has their allergen,
      // so a later "yes" must not be able to confirm it
      await store.cancelPendingOrder(scope, since);
    }
  } finally {
    // the call is paid even if saving the order failed
    await store.logLlmCall({
      customerId: scope.customerId,
      call: outcome.call,
      purpose: "extract_order",
      orderId,
      error: null,
    });
  }

  const needsAddress = decision.status === "confirm" && pending !== null && pending.delivery === null;
  const nothingToResolve =
    (decision.status === "confirm" || decision.status === "cancel") && orderId === null && !needsAddress;
  let reply: string;
  if (nothingToResolve) {
    reply = NO_PENDING_ORDER_REPLY;
  } else if (needsAddress) {
    reply = askAddressReply(info);
  } else if (decision.status === "address" && !isAcceptableAddress(decision.address)) {
    reply = ADDRESS_REFUSED_REPLY;
  } else if (decision.status === "address") {
    reply = addressReply(pending, delivery, menu, info);
  } else {
    reply = formatReply(decision, menu, pending?.delivery ?? null);
  }
  if (unavailable.length > 0) {
    reply = unavailableReply(unavailable);
  }
  if (decision.status === "order" && pending) {
    const changes = changeLines(pending.items, decision.items, menu);
    if (changes.length > 0) {
      reply = `${changes.join("\n")}\n\n${reply}`;
    }
  }
  const askedAboutAllergy = history.some((entry) => entry.role === "bot" && entry.text.includes(ALLERGY_QUESTION));
  if (decision.status === "order" && !askedAboutAllergy) {
    reply = `${reply}\n${ALLERGY_QUESTION}`;
  }
  // "да, а сколько ждать?" or "плов, и через сколько привезете?": the order part is handled first,
  // then the question gets its answer in the same reply
  const asksToo = "has_question" in outcome.extraction && outcome.extraction.has_question;
  if (asksToo && !nothingToResolve && unavailable.length === 0) {
    // the order part is already saved or confirmed, so a failed answer must not hide it behind an error:
    // the customer would think the order failed and order again
    let answer: string;
    try {
      answer = await answerQuestion(deps, scope, info, menu, history, message.text, reply);
    } catch (error) {
      log.error("question after the order part failed", error);
      answer = QUESTION_FAILED_REPLY;
    }
    reply = `${reply}\n\n${answer}`;
  }
  await store.saveMessage(scope, { role: "bot", text: reply });

  return { ok: true, decision, orderId, reply };
}

function addressReply(
  pending: PendingOrder | null,
  delivery: Delivery | null,
  menu: MenuItem[],
  info: RestaurantInfo,
): string {
  if (!delivery) {
    return unknownDistrictReply(info);
  }
  if (!pending) {
    return ADDRESS_BEFORE_ORDER_REPLY;
  }
  return formatReply({ status: "order", items: pending.items, notes: [] }, menu, delivery);
}

// only a failed call goes to the fallback: timeouts, network errors, a provider that is down.
// a bad answer is a normal result that comes back as ok: false and is not retried with another model
async function withFallback<T>(
  deps: Deps,
  scope: DialogScope,
  purpose: LlmCallLog["purpose"],
  call: (provider: LlmProvider, model: ModelId) => Promise<T>,
): Promise<T> {
  try {
    return await call(deps.provider, deps.model);
  } catch (error) {
    await logFailedCalls(deps, scope, purpose, error);
    if (!deps.fallback) {
      throw error;
    }
    log.error("model failed, trying the fallback", error, { model: deps.model, fallback: deps.fallback.model });
    try {
      return await call(deps.fallback.provider, deps.fallback.model);
    } catch (fallbackError) {
      await logFailedCalls(deps, scope, purpose, fallbackError);
      throw fallbackError;
    }
  }
}

// a failed attempt is logged too: its time is real, and an agent may have paid for steps before it failed
async function logFailedCalls(
  deps: Deps,
  scope: DialogScope,
  purpose: LlmCallLog["purpose"],
  error: unknown,
): Promise<void> {
  if (!(error instanceof LlmCallError)) {
    return;
  }
  for (const call of error.calls) {
    const failed = call === error.calls.at(-1);
    await deps.store.logLlmCall({
      customerId: scope.customerId,
      call,
      purpose,
      orderId: null,
      error: failed ? error.message : null,
    });
  }
}

// the found dishes of a large menu, or null to show the whole menu. the order is checked against the whole menu anyway
async function menuForModel(
  deps: Deps,
  scope: DialogScope,
  menu: MenuItem[],
  history: DialogMessage[],
  text: string,
): Promise<MenuItem[] | null> {
  if (!deps.menuSearch || menu.length <= FULL_MENU_LIMIT) {
    return null;
  }
  try {
    return await searchAndLog(deps, deps.menuSearch, scope, menu, searchQueries(history, text, deps.menuSearch));
  } catch (error) {
    // the whole menu costs more but still works, so a failed search does not stop the order
    log.error("menu search failed, sending the whole menu", error);
    return null;
  }
}

// the embedding call is paid too, so it is logged like the model calls
async function searchAndLog(
  deps: Deps,
  search: MenuSearch,
  scope: DialogScope,
  menu: MenuItem[],
  queries: SearchQuery[],
): Promise<MenuItem[]> {
  const selection = await selectMenu(search, scope.restaurantId, menu, queries);
  if (selection.embedding) {
    await deps.store.logLlmCall({
      customerId: scope.customerId,
      call: {
        provider: search.embedder.provider,
        model: EMBEDDING_MODEL,
        promptVersion: "embedding",
        inputTokens: selection.embedding.tokens,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        latencyMs: selection.embedding.latencyMs,
        costUsd: selection.embedding.costUsd,
        response: selection.items.map((item) => item.id).join(","),
      },
      purpose: "search_menu",
      orderId: null,
      error: null,
    });
  }
  return selection.items;
}

async function answerQuestion(
  deps: Deps,
  scope: DialogScope,
  // already loaded for the message, so the agent does not read it again
  info: RestaurantInfo,
  menu: MenuItem[],
  history: DialogMessage[],
  text: string,
  alreadyAnswered?: string,
): Promise<string> {
  const search = deps.menuSearch;
  // a small menu is read whole with get_menu, a large one also gets a search by meaning
  const searchMenu =
    search && menu.length > FULL_MENU_LIMIT
      ? (query: string) => searchAndLog(deps, search, scope, menu, searchQueries([], query, search))
      : undefined;
  const run = await withFallback(deps, scope, "answer_question", (provider, model) =>
    runAgent({
      provider,
      model,
      system: buildAgentSystem(info.name),
      history,
      question: text,
      ...(alreadyAnswered && { alreadyAnswered }),
      tools: createTools(deps.store, scope, searchMenu ? { searchMenu } : {}),
      maxSteps: AGENT_MAX_STEPS,
    }),
  );
  for (const call of run.calls) {
    await deps.store.logLlmCall({
      customerId: scope.customerId,
      call,
      purpose: "answer_question",
      orderId: null,
      error: null,
    });
  }
  return run.reply;
}
