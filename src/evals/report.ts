import type { LlmCall } from "../llm/types.ts";

// what the summary needs from one case, so order evals and agent evals share one report
export type ScoredCase = {
  fixtureId: string;
  verdict: string;
  critical: boolean;
  call: LlmCall;
  shownDishes?: number;
  recall?: number | null;
};

export type ModelSummary = {
  model: string;
  provider: string;
  promptVersion: string;
  runs: number;
  cases: number;
  accuracy: number;
  // fixtures answered right in every run: a bot that is right only sometimes is worse than its average
  stableFixtures: number;
  totalFixtures: number;
  criticalFailures: number;
  costPer100Usd: number;
  latencyP50Ms: number;
  latencyP95Ms: number;
  avgInputTokens: number;
  avgOutputTokens: number;
  // share of input tokens read from the prompt cache
  cacheReadShare: number;
  // only with a menu search: average dishes shown and the share of needed dishes that were found
  avgShownDishes: number | null;
  searchRecall: number | null;
  failures: Record<string, number>;
};

export function summarize(results: ScoredCase[], runs: number): ModelSummary {
  const [first] = results;
  if (!first) {
    throw new Error("no results to summarize");
  }

  const passed = results.filter((result) => result.verdict === "ok");
  const byFixture = Map.groupBy(results, (result) => result.fixtureId);
  const stable = [...byFixture.values()].filter((group) => group.every((result) => result.verdict === "ok"));

  const failures: Record<string, number> = {};
  for (const result of results) {
    if (result.verdict !== "ok") {
      failures[result.verdict] = (failures[result.verdict] ?? 0) + 1;
    }
  }

  const latencies = results.map((result) => result.call.latencyMs).toSorted((a, b) => a - b);
  const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
  const allInput = sum(results.map(({ call }) => call.inputTokens + call.cacheReadTokens + call.cacheWriteTokens));
  const shown = results.flatMap((result) => (result.shownDishes === undefined ? [] : [result.shownDishes]));
  const recalls = results.flatMap((result) => (typeof result.recall === "number" ? [result.recall] : []));

  return {
    model: first.call.model,
    provider: first.call.provider,
    promptVersion: first.call.promptVersion,
    runs,
    cases: results.length,
    accuracy: passed.length / results.length,
    stableFixtures: stable.length,
    totalFixtures: byFixture.size,
    criticalFailures: results.filter((result) => result.critical).length,
    costPer100Usd: (sum(results.map((result) => result.call.costUsd)) / results.length) * 100,
    latencyP50Ms: percentile(latencies, 0.5),
    latencyP95Ms: percentile(latencies, 0.95),
    avgInputTokens: Math.round(allInput / results.length),
    avgOutputTokens: Math.round(sum(results.map((result) => result.call.outputTokens)) / results.length),
    cacheReadShare: allInput === 0 ? 0 : sum(results.map((result) => result.call.cacheReadTokens)) / allInput,
    avgShownDishes: shown.length === 0 ? null : Math.round(sum(shown) / shown.length),
    searchRecall: recalls.length === 0 ? null : sum(recalls) / recalls.length,
    failures,
  };
}

export function toMarkdown(summaries: ModelSummary[]): string {
  const header = [
    "| Model | Prompt | Accuracy | Stable | Critical | Cost per 100 messages | Latency p50 | Latency p95 | Tokens in / out | From cache | Dishes shown | Search recall | Failures |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|---|",
  ];
  const rows = summaries.map((summary) => {
    const failures = Object.entries(summary.failures)
      .map(([verdict, count]) => `${verdict} ${count}`)
      .join(", ");
    return [
      summary.model,
      summary.promptVersion,
      `${(summary.accuracy * 100).toFixed(0)}%`,
      `${summary.stableFixtures}/${summary.totalFixtures}`,
      `${summary.criticalFailures}`,
      `$${summary.costPer100Usd.toFixed(3)}`,
      `${(summary.latencyP50Ms / 1000).toFixed(1)} s`,
      `${(summary.latencyP95Ms / 1000).toFixed(1)} s`,
      `${summary.avgInputTokens} / ${summary.avgOutputTokens}`,
      `${(summary.cacheReadShare * 100).toFixed(0)}%`,
      summary.avgShownDishes === null ? "n/a" : `${summary.avgShownDishes}`,
      summary.searchRecall === null ? "n/a" : `${(summary.searchRecall * 100).toFixed(0)}%`,
      failures || "none",
    ].join(" | ");
  });
  return [...header, ...rows.map((row) => `| ${row} |`)].join("\n");
}

function percentile(sorted: number[], p: number): number {
  const index = Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1);
  return sorted[Math.max(0, index)] ?? 0;
}
