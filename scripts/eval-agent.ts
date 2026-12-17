import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { config } from "../src/config.ts";
import { menuSchema } from "../src/domain/menu.ts";
import { restaurantInfoSchema } from "../src/domain/restaurant.ts";
import { loadAgentFixtures } from "../src/evals/agent/fixture.ts";
import { type AgentCaseResult, runAgentEval } from "../src/evals/agent/run.ts";
import { createCachedEmbedder } from "../src/evals/cached-embedder.ts";
import { type ModelSummary, summarize, toMarkdown } from "../src/evals/report.ts";
import { DEFAULT_MODEL, MODELS, type ModelId } from "../src/llm/models.ts";
import { createOpenAiEmbedder } from "../src/llm/openai-embedder.ts";
import { createProvider } from "../src/llm/providers.ts";
import { FULL_MENU_LIMIT } from "../src/ordering/handle-message.ts";
import { embeddingsPath, loadMenuEmbeddings } from "../src/retrieval/menu-embeddings.ts";
import { createMemoryIndex, type MenuSearch } from "../src/retrieval/menu-search.ts";

const { values } = parseArgs({
  options: {
    models: { type: "string", default: DEFAULT_MODEL },
    runs: { type: "string", default: "1" },
    concurrency: { type: "string", default: "4" },
    // small: 16 dishes, large: 262 dishes with search_menu
    menu: { type: "string", default: "small" },
  },
});

const MENUS = {
  small: { menu: "data/menu.json", restaurant: "data/restaurant.json", fixtures: "evals/agent-fixtures" },
  large: {
    menu: "data/menu.large.json",
    restaurant: "data/restaurant.large.json",
    fixtures: "evals/agent-fixtures-large",
  },
} as const;
if (values.menu !== "small" && values.menu !== "large") {
  throw new Error("--menu must be small or large");
}
const paths = MENUS[values.menu];

const models = values.models.split(",").map((name) => name.trim());
for (const model of models) {
  if (!(model in MODELS)) {
    throw new Error(`unknown model ${model}, expected one of: ${Object.keys(MODELS).join(", ")}`);
  }
}
const runs = Number(values.runs);
const concurrency = Number(values.concurrency);

const menu = menuSchema.parse(JSON.parse(readFileSync(paths.menu, "utf8"))).items;
const restaurant = restaurantInfoSchema.parse(JSON.parse(readFileSync(paths.restaurant, "utf8")));
const fixtures = loadAgentFixtures(paths.fixtures);
const embedder = createCachedEmbedder(
  config.OPENAI_API_KEY ? createOpenAiEmbedder(config.OPENAI_API_KEY) : null,
  "evals/embeddings-cache.json",
);
// the same rule as the bot: search only for a menu too large to read whole
const search: MenuSearch | undefined =
  menu.length > FULL_MENU_LIMIT
    ? {
        embedder,
        index: createMemoryIndex(menu, loadMenuEmbeddings(embeddingsPath(paths.menu), menu)),
        k: 20,
        perPart: 5,
      }
    : undefined;
console.log(`${fixtures.length} agent fixtures x ${runs} runs x ${models.length} models, ${values.menu} menu\n`);

const summaries: ModelSummary[] = [];
const allResults: Record<string, AgentCaseResult[]> = {};

for (const model of models as ModelId[]) {
  process.stdout.write(`${model} `);
  const results = await runAgentEval({
    provider: createProvider(MODELS[model].provider),
    model,
    menu,
    restaurant,
    ...(search && { search }),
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

embedder.save();
mkdirSync("evals/results", { recursive: true });
const file = `evals/results/agent-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
writeFileSync(
  file,
  `${JSON.stringify({ fixtures: fixtures.length, runs, summaries, results: allResults }, null, 2)}\n`,
);
console.log(`saved ${file}`);
