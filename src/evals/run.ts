import type { MenuItem } from "../domain/menu.ts";
import { type Decision, decideOrder } from "../domain/order.ts";
import { extractOrder } from "../extraction/extract-order.ts";
import type { ModelId } from "../llm/models.ts";
import type { LlmCall, LlmProvider } from "../llm/types.ts";
import { type MenuSearch, searchQueries, selectMenu } from "../retrieval/menu-search.ts";
import type { Fixture } from "./fixture.ts";
import { score, type Verdict } from "./score.ts";
import { isCritical } from "./severity.ts";

export type CaseResult = {
  fixtureId: string;
  run: number;
  // "invalid_output" when the answer did not pass the schema, so there is no decision to score
  verdict: Verdict | "invalid_output";
  critical: boolean;
  decision: Decision | null;
  error: string | null;
  call: LlmCall;
  // with a menu search: dishes shown to the model, and the share of the needed dishes among them.
  // recall is null when the answer needs no dish, like a confirm or a question
  shownDishes: number;
  // what the model said about a question in the message, null when its answer had no such field
  hasQuestion: boolean | null;
  recall: number | null;
};

export type EvalOptions = {
  provider: LlmProvider;
  model: ModelId;
  menu: MenuItem[];
  // the delivery zones of the menu's restaurant
  districts: string[];
  fixtures: Fixture[];
  // without it the model sees the whole menu
  search?: MenuSearch;
  runs: number;
  concurrency: number;
  onResult?: (result: CaseResult) => void;
};

export async function runEval(options: EvalOptions): Promise<CaseResult[]> {
  const { provider, model, menu, districts, fixtures, search } = options;

  const extract = async (fixture: Fixture) => {
    if (!search) {
      return {
        shown: menu,
        outcome: await extractOrder(provider, model, {
          menu,
          districts,
          message: fixture.message,
          history: fixture.history,
        }),
      };
    }
    const selection = await selectMenu(search, "eval", menu, searchQueries(fixture.history, fixture.message, search));
    const outcome = await extractOrder(provider, model, {
      menu,
      districts,
      message: fixture.message,
      history: fixture.history,
      foundDishes: selection.items,
    });
    return { shown: selection.items, outcome };
  };

  // the first call with a new schema waits while the api compiles it, which would spoil the latency numbers
  const [first] = fixtures;
  if (first) {
    await extract(first);
  }

  const cases = Array.from({ length: options.runs }, (_, run) =>
    fixtures.map((fixture) => ({ fixture, run: run + 1 })),
  ).flat();

  return mapWithConcurrency(cases, options.concurrency, async ({ fixture, run }) => {
    const { shown, outcome } = await extract(fixture);
    const searched = { shownDishes: shown.length, recall: search ? searchRecall(fixture.expected, shown) : null };
    const hasQuestion = outcome.ok && "has_question" in outcome.extraction ? outcome.extraction.has_question : null;
    let result: CaseResult;
    if (outcome.ok) {
      const decision = decideOrder(outcome.extraction, menu, fixture.customer.allergies);
      result = {
        fixtureId: fixture.id,
        run,
        ...assess(decision, fixture.expected, { expected: fixture.has_question, actual: hasQuestion }),
        decision,
        error: null,
        call: outcome.call,
        ...searched,
        hasQuestion,
      };
    } else {
      // the bot answers "could not understand" here, which is annoying but not dangerous
      result = {
        fixtureId: fixture.id,
        run,
        verdict: "invalid_output",
        critical: false,
        decision: null,
        error: outcome.error,
        call: outcome.call,
        ...searched,
        hasQuestion,
      };
    }
    options.onResult?.(result);
    return result;
  });
}

// the dishes the model has to see to give the expected answer. substitutes for an allergen are picked
// by the code from the whole menu, so they are not needed
function neededDishes(expected: Decision): string[] {
  if (expected.status === "order") {
    return expected.items.map((item) => item.menu_item_id);
  }
  if (expected.status !== "clarify") {
    return [];
  }
  switch (expected.reason) {
    case "ambiguous_item":
      return expected.candidates;
    case "allergen_conflict":
      return [expected.menu_item_id, ...expected.kept_items.map((item) => item.menu_item_id)];
    case "not_in_menu":
    case "unknown_allergy":
      return [];
  }
}

export function searchRecall(expected: Decision, shown: MenuItem[]): number | null {
  const needed = [...new Set(neededDishes(expected))];
  if (needed.length === 0) {
    return null;
  }
  const shownIds = new Set(shown.map((item) => item.id));
  return needed.filter((id) => shownIds.has(id)).length / needed.length;
}

export function assess(
  decision: Decision,
  expected: Decision,
  question: { expected: boolean | undefined; actual: boolean | null } = { expected: undefined, actual: null },
): { verdict: Verdict; critical: boolean } {
  let verdict = score(decision, expected);
  // a right order that drops the customer's question still leaves them without an answer
  if (verdict === "ok" && question.expected !== undefined && question.actual !== null) {
    verdict = question.actual === question.expected ? "ok" : "missed_question";
  }
  return { verdict, critical: isCritical(decision, expected) };
}

// a few calls at a time: faster than one by one, and still far from the api rate limits
export async function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  // all workers pull from one iterator, so each item is taken exactly once
  const queue = items.entries();
  const worker = async () => {
    for (const [index, item] of queue) {
      results[index] = await fn(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
