import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { menuSchema } from "../src/domain/menu.ts";
import { restaurantInfoSchema } from "../src/domain/restaurant.ts";
import { loadAgentFixtures } from "../src/evals/agent/fixture.ts";
import { type AgentCaseResult, runAgentEval } from "../src/evals/agent/run.ts";
import { type ModelSummary, summarize, toMarkdown } from "../src/evals/report.ts";
import { DEFAULT_MODEL, MODELS, type ModelId } from "../src/llm/models.ts";
import { createProvider } from "../src/llm/providers.ts";

const { values } = parseArgs({
  options: {
    models: { type: "string", default: DEFAULT_MODEL },
    runs: { type: "string", default: "1" },
    concurrency: { type: "string", default: "4" },
  },
});

const models = values.models.split(",").map((name) => name.trim());
for (const model of models) {
  if (!(model in MODELS)) {
    throw new Error(`unknown model ${model}, expected one of: ${Object.keys(MODELS).join(", ")}`);
  }
}
const runs = Number(values.runs);
const concurrency = Number(values.concurrency);

const menu = menuSchema.parse(JSON.parse(readFileSync("data/menu.json", "utf8"))).items;
const restaurant = restaurantInfoSchema.parse(JSON.parse(readFileSync("data/restaurant.json", "utf8")));
const fixtures = loadAgentFixtures("evals/agent-fixtures");
console.log(`${fixtures.length} agent fixtures x ${runs} runs x ${models.length} models\n`);

const summaries: ModelSummary[] = [];
const allResults: Record<string, AgentCaseResult[]> = {};

for (const model of models as ModelId[]) {
  process.stdout.write(`${model} `);
  const results = await runAgentEval({
    provider: createProvider(MODELS[model].provider),
    model,
    menu,
    restaurant,
    fixtures,
    runs,
    concurrency,
    onResult: (result) => process.stdout.write(result.verdict === "ok" ? "." : "x"),
  });
  process.stdout.write("\n");

  for (const result of results.filter((entry) => entry.verdict !== "ok")) {
    const expected = fixtures.find((fixture) => fixture.id === result.fixtureId)?.expected;
    console.log(`  ${result.fixtureId} run ${result.run}: ${result.verdict}${result.critical ? ", CRITICAL" : ""}`);
    console.log(`    tools ${JSON.stringify(result.tools)}, reply: ${result.reply.replaceAll("\n", " ")}`);
    console.log(`    want  ${JSON.stringify(expected)}`);
  }

  allResults[model] = results;
  summaries.push(summarize(results, runs));
}

console.log(`\n${toMarkdown(summaries)}\n`);

mkdirSync("evals/results", { recursive: true });
const file = `evals/results/agent-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
writeFileSync(
  file,
  `${JSON.stringify({ fixtures: fixtures.length, runs, summaries, results: allResults }, null, 2)}\n`,
);
console.log(`saved ${file}`);
