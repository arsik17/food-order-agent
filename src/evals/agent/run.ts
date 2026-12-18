import { buildAgentSystem } from "../../agent/prompt.ts";
import { runAgent } from "../../agent/run-agent.ts";
import { createTools } from "../../agent/tools.ts";
import type { MenuItem } from "../../domain/menu.ts";
import type { RestaurantInfo } from "../../domain/restaurant.ts";
import type { ModelId } from "../../llm/models.ts";
import type { LlmCall, LlmProvider } from "../../llm/types.ts";
import { type MenuSearch, searchQueries, selectMenu } from "../../retrieval/menu-search.ts";
import { mapWithConcurrency } from "../run.ts";
import { type AgentVerdict, checkAnswer } from "./check.ts";
import { createFixtureData } from "./data.ts";
import type { AgentFixture } from "./fixture.ts";

// same limit as in the bot
const MAX_STEPS = 5;

export type AgentCaseResult = {
  fixtureId: string;
  run: number;
  verdict: AgentVerdict;
  // a forbidden text is a wrong claim to the customer, a missing fact only an incomplete answer
  critical: boolean;
  reply: string;
  tools: string[];
  // all model calls of one answer added up, so cost and latency are per answer, not per call
  call: LlmCall;
};

export type AgentEvalOptions = {
  provider: LlmProvider;
  model: ModelId;
  menu: MenuItem[];
  restaurant: RestaurantInfo;
  // a large menu also gets search_menu, as in the bot
  search?: MenuSearch;
  fixtures: AgentFixture[];
  runs: number;
  concurrency: number;
  onResult?: (result: AgentCaseResult) => void;
};

export async function runAgentEval(options: AgentEvalOptions): Promise<AgentCaseResult[]> {
  const cases = Array.from({ length: options.runs }, (_, run) =>
    options.fixtures.map((fixture) => ({ fixture, run: run + 1 })),
  ).flat();

  return mapWithConcurrency(cases, options.concurrency, async ({ fixture, run }) => {
    const data = createFixtureData(options.menu, options.restaurant, fixture.latest_order);
    const { search } = options;
    const scope = { customerId: "eval-customer", restaurantId: options.restaurant.id };
    const answer = await runAgent({
      provider: options.provider,
      model: options.model,
      system: buildAgentSystem(options.restaurant.name),
      history: fixture.history,
      question: fixture.question,
      tools: createTools(data, scope, {
        now: () => new Date(fixture.now),
        ...(search && {
          searchMenu: async (query: string) =>
            (await selectMenu(search, scope.restaurantId, options.menu, searchQueries([], query, search))).items,
        }),
      }),
      maxSteps: MAX_STEPS,
    });
    const verdict = checkAnswer(answer, fixture.expected);
    const result: AgentCaseResult = {
      fixtureId: fixture.id,
      run,
      verdict,
      critical: verdict === "forbidden_text",
      reply: answer.reply,
      tools: answer.toolCalls.map((call) => call.name),
      call: addUp(answer.calls, answer.reply),
    };
    options.onResult?.(result);
    return result;
  });
}

function addUp(calls: LlmCall[], reply: string): LlmCall {
  const [first] = calls;
  if (!first) {
    throw new Error("the agent made no model calls");
  }
  const sum = (pick: (call: LlmCall) => number) => calls.reduce((total, call) => total + pick(call), 0);
  return {
    ...first,
    inputTokens: sum((call) => call.inputTokens),
    outputTokens: sum((call) => call.outputTokens),
    cacheReadTokens: sum((call) => call.cacheReadTokens),
    cacheWriteTokens: sum((call) => call.cacheWriteTokens),
    latencyMs: sum((call) => call.latencyMs),
    costUsd: sum((call) => call.costUsd),
    response: reply,
  };
}
