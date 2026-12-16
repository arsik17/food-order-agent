import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { menuSchema } from "../src/domain/menu.ts";
import { loadFixtures } from "../src/evals/fixture.ts";
import { type ModelSummary, summarize, toMarkdown } from "../src/evals/report.ts";
import { type CaseResult, runEval } from "../src/evals/run.ts";
import { DEFAULT_MODEL, MODELS, type ModelId } from "../src/llm/models.ts";
import { createProvider } from "../src/llm/providers.ts";

const { values } = parseArgs({
  options: {
    models: { type: "string", default: DEFAULT_MODEL },
    runs: { type: "string", default: "1" },
    concurrency: { type: "string", default: "4" },
    cache: { type: "string", default: "on" },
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
if (values.cache !== "on" && values.cache !== "off") {
  throw new Error("--cache must be on or off");
}
const cache = values.cache === "on";

const menu = menuSchema.parse(JSON.parse(readFileSync("evals/menu.small.json", "utf8"))).items;
const fixtures = loadFixtures("evals/fixtures", menu);
console.log(`${fixtures.length} fixtures x ${runs} runs x ${models.length} models, cache ${values.cache}\n`);

const summaries: ModelSummary[] = [];
const allResults: Record<string, CaseResult[]> = {};

for (const model of models as ModelId[]) {
  const provider = createProvider(MODELS[model].provider, { cacheSystem: cache });
  process.stdout.write(`${model} `);
  const results = await runEval({
    provider,
    model,
    menu,
    fixtures,
    runs,
    concurrency,
    onResult: (result) => process.stdout.write(result.verdict === "ok" ? "." : "x"),
  });
  process.stdout.write("\n");

  for (const result of results.filter((entry) => entry.verdict !== "ok")) {
    const expected = fixtures.find((fixture) => fixture.id === result.fixtureId)?.expected;
    console.log(`  ${result.fixtureId} run ${result.run}: ${result.verdict}${result.critical ? ", CRITICAL" : ""}`);
    console.log(`    got  ${result.error ?? JSON.stringify(result.decision)}`);
    console.log(`    want ${JSON.stringify(expected)}`);
  }

  allResults[model] = results;
  summaries.push(summarize(results, runs));
}

const table = toMarkdown(summaries);
console.log(`\n${table}\n`);

mkdirSync("evals/results", { recursive: true });
const file = `evals/results/${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
writeFileSync(
  file,
  `${JSON.stringify({ fixtures: fixtures.length, runs, cache, summaries, results: allResults }, null, 2)}\n`,
);
console.log(`saved ${file}`);
