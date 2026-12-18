import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { config } from "../src/config.ts";
import { menuSchema } from "../src/domain/menu.ts";
import { restaurantInfoSchema } from "../src/domain/restaurant.ts";
import { createCachedEmbedder } from "../src/evals/cached-embedder.ts";
import { loadFixtures } from "../src/evals/fixture.ts";
import { menuSubset } from "../src/evals/menu-subset.ts";
import { type ModelSummary, summarize, toMarkdown } from "../src/evals/report.ts";
import { type CaseResult, runEval } from "../src/evals/run.ts";
import { DEFAULT_MODEL, MODELS, type ModelId } from "../src/llm/models.ts";
import { createOpenAiEmbedder } from "../src/llm/openai-embedder.ts";
import { createProvider } from "../src/llm/providers.ts";
import { embeddingsPath, loadMenuEmbeddings } from "../src/retrieval/menu-embeddings.ts";
import { createMemoryIndex, type MenuSearch } from "../src/retrieval/menu-search.ts";

const { values } = parseArgs({
  options: {
    models: { type: "string", default: DEFAULT_MODEL },
    runs: { type: "string", default: "1" },
    concurrency: { type: "string", default: "4" },
    cache: { type: "string", default: "on" },
    // small: 16 dishes and evals/fixtures, large: 262 dishes and evals/fixtures-large
    menu: { type: "string", default: "small" },
    // on: the model sees only the dishes found for each message
    search: { type: "string", default: "off" },
    k: { type: "string", default: "20" },
    "per-part": { type: "string", default: "5" },
    // cuts the menu down to this many dishes, keeping every dish the fixtures need
    "menu-size": { type: "string" },
  },
});

const MENUS = {
  small: { menu: "data/menu.json", restaurant: "data/restaurant.json", fixtures: "evals/fixtures" },
  large: { menu: "data/menu.large.json", restaurant: "data/restaurant.large.json", fixtures: "evals/fixtures-large" },
} as const;
if (values.menu !== "small" && values.menu !== "large") {
  throw new Error("--menu must be small or large");
}
if (values.search !== "on" && values.search !== "off") {
  throw new Error("--search must be on or off");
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
if (values.cache !== "on" && values.cache !== "off") {
  throw new Error("--cache must be on or off");
}
const cache = values.cache === "on";

const fullMenu = menuSchema.parse(JSON.parse(readFileSync(paths.menu, "utf8"))).items;
const fixtures = loadFixtures(paths.fixtures, fullMenu);
const districts = restaurantInfoSchema
  .parse(JSON.parse(readFileSync(paths.restaurant, "utf8")))
  .delivery_zones.map((zone) => zone.district);
const menu = values["menu-size"] ? menuSubset(fullMenu, fixtures, Number(values["menu-size"])) : fullMenu;
const embedder = createCachedEmbedder(
  config.OPENAI_API_KEY ? createOpenAiEmbedder(config.OPENAI_API_KEY) : null,
  "evals/embeddings-cache.json",
);
const search: MenuSearch | undefined =
  values.search === "on"
    ? {
        embedder,
        index: createMemoryIndex(menu, loadMenuEmbeddings(embeddingsPath(paths.menu), fullMenu)),
        k: Number(values.k),
        perPart: Number(values["per-part"]),
      }
    : undefined;
const searchLabel = search ? `search k=${search.k} per part=${search.perPart}` : "whole menu";
console.log(
  `${fixtures.length} fixtures x ${runs} runs x ${models.length} models, ${values.menu} menu of ${menu.length} dishes, ${searchLabel}, cache ${values.cache}\n`,
);

const summaries: ModelSummary[] = [];
const allResults: Record<string, CaseResult[]> = {};

for (const model of models as ModelId[]) {
  const provider = createProvider(MODELS[model].provider, { cacheSystem: cache });
  process.stdout.write(`${model} `);
  const results = await runEval({
    provider,
    model,
    menu,
    districts,
    fixtures,
    ...(search && { search }),
    runs,
    concurrency,
    onResult: (result) => process.stdout.write(result.verdict === "ok" ? "." : "x"),
  });
  process.stdout.write("\n");

  for (const result of results.filter((entry) => entry.verdict !== "ok")) {
    const expected = fixtures.find((fixture) => fixture.id === result.fixtureId)?.expected;
    console.log(`  ${result.fixtureId} run ${result.run}: ${result.verdict}${result.critical ? ", CRITICAL" : ""}`);
    console.log(`    got  ${result.error ?? JSON.stringify(result.decision)}`);
    if (result.recall !== null && result.recall < 1) {
      console.log(`    search found ${Math.round(result.recall * 100)}% of the needed dishes`);
    }
    console.log(`    want ${JSON.stringify(expected)}`);
  }

  allResults[model] = results;
  summaries.push(summarize(results, runs));
}

const table = toMarkdown(summaries);
console.log(`\n${table}\n`);

embedder.save();
mkdirSync("evals/results", { recursive: true });
const file = `evals/results/${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
writeFileSync(
  file,
  `${JSON.stringify({ menu: values.menu, menuSize: menu.length, search: searchLabel, fixtures: fixtures.length, runs, cache, summaries, results: allResults }, null, 2)}\n`,
);
console.log(`saved ${file}`);
