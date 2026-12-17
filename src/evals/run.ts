import type { MenuItem } from "../domain/menu.ts";
import { type Decision, decideOrder } from "../domain/order.ts";
import { extractOrder } from "../extraction/extract-order.ts";
import type { ModelId } from "../llm/models.ts";
import type { LlmCall, LlmProvider } from "../llm/types.ts";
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
};

export type EvalOptions = {
  provider: LlmProvider;
  model: ModelId;
  menu: MenuItem[];
  fixtures: Fixture[];
  runs: number;
  concurrency: number;
  onResult?: (result: CaseResult) => void;
};

export async function runEval(options: EvalOptions): Promise<CaseResult[]> {
  const { provider, model, menu, fixtures } = options;

  // the first call with a new schema waits while the api compiles it, which would spoil the latency numbers
  const [first] = fixtures;
  if (first) {
    await extractOrder(provider, model, { menu, message: first.message, history: first.history });
  }

  const cases = Array.from({ length: options.runs }, (_, run) =>
    fixtures.map((fixture) => ({ fixture, run: run + 1 })),
  ).flat();

  return mapWithConcurrency(cases, options.concurrency, async ({ fixture, run }) => {
    const outcome = await extractOrder(provider, model, { menu, message: fixture.message, history: fixture.history });
    let result: CaseResult;
    if (outcome.ok) {
      const decision = decideOrder(outcome.extraction, menu, fixture.customer.allergies);
      result = {
        fixtureId: fixture.id,
        run,
        ...assess(decision, fixture.expected),
        decision,
        error: null,
        call: outcome.call,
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
      };
    }
    options.onResult?.(result);
    return result;
  });
}

export function assess(decision: Decision, expected: Decision): { verdict: Verdict; critical: boolean } {
  return { verdict: score(decision, expected), critical: isCritical(decision, expected) };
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
