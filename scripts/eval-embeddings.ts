import { readFileSync } from "node:fs";
import { config } from "../src/config.ts";
import { menuSchema } from "../src/domain/menu.ts";
import { loadFixtures } from "../src/evals/fixture.ts";
import { searchRecall } from "../src/evals/run.ts";
import { EMBEDDING_MODELS, type Embedder, type EmbeddingModelId } from "../src/llm/embeddings.ts";
import { createGoogleEmbedder } from "../src/llm/google-embedder.ts";
import { createOpenAiEmbedder } from "../src/llm/openai-embedder.ts";
import { dishText } from "../src/retrieval/menu-embeddings.ts";
import { createMemoryIndex, searchQueries, selectMenu } from "../src/retrieval/menu-search.ts";

// gemini does not report tokens for embeddings, so its row shows the price instead of the cost.
// compares embedding models on the search alone, with the bot's own queries. every model embeds the menus and
// all queries again, so a run costs a few tenths of a cent per model and calls no llm

const CANDIDATES: { model: EmbeddingModelId; dimensions: number }[] = [
  { model: "text-embedding-3-small", dimensions: 256 },
  { model: "text-embedding-3-large", dimensions: 256 },
  { model: "gemini-embedding-001", dimensions: 256 },
  { model: "gemini-embedding-001", dimensions: 768 },
];
// the bot's settings, then a tight one that leaves a model less room, so close models still differ
const MENUS = [
  { name: "large", menu: "data/menu.large.json", fixtures: "evals/fixtures-large", k: 20, perPart: 5 },
  { name: "large, tight", menu: "data/menu.large.json", fixtures: "evals/fixtures-large", k: 10, perPart: 2 },
  { name: "small", menu: "data/menu.json", fixtures: "evals/fixtures", k: 5, perPart: 5 },
];

function createEmbedder(model: EmbeddingModelId, dimensions: number): Embedder {
  const provider = EMBEDDING_MODELS[model].provider;
  const key = provider === "openai" ? config.OPENAI_API_KEY : config.GEMINI_API_KEY;
  if (!key) {
    throw new Error(`no api key for ${provider}`);
  }
  return provider === "openai"
    ? createOpenAiEmbedder(key, model, dimensions)
    : createGoogleEmbedder(key, model, dimensions);
}

// serves vectors that were embedded up front, so the search below makes no more api calls
function fromMap(model: EmbeddingModelId, vectors: Map<string, number[]>): Embedder {
  return {
    provider: EMBEDDING_MODELS[model].provider,
    model,
    embed: async (texts) => ({
      vectors: texts.map((text) => vectors.get(text) ?? []),
      tokens: 0,
      latencyMs: 0,
      costUsd: 0,
    }),
  };
}

console.log(`| Model | Size |${MENUS.map((menu) => ` Recall, ${menu.name} menu | Missed |`).join("")} Tokens | Cost |`);
console.log(`|---|---|${MENUS.map(() => "---|---|").join("")}---|---|`);

for (const candidate of CANDIDATES) {
  const embedder = createEmbedder(candidate.model, candidate.dimensions);
  let tokens = 0;
  let cost = 0;
  const cells: string[] = [];

  for (const paths of MENUS) {
    const menu = menuSchema.parse(JSON.parse(readFileSync(paths.menu, "utf8"))).items;
    const fixtures = loadFixtures(paths.fixtures, menu);

    const dishes = await embedder.embed(menu.map(dishText), "document");
    const sizes = { k: paths.k, perPart: paths.perPart };
    const queries = [
      ...new Set(
        fixtures.flatMap((fixture) =>
          searchQueries(fixture.history, fixture.message, sizes).map((query) => query.text),
        ),
      ),
    ];
    const asked = await embedder.embed(queries, "query");
    tokens += dishes.tokens + asked.tokens;
    cost += dishes.costUsd + asked.costUsd;

    const index = createMemoryIndex(menu, {
      model: "text-embedding-3-large",
      dimensions: 256,
      vectors: Object.fromEntries(menu.map((item, i) => [item.id, dishes.vectors[i] ?? []])),
    });
    const search = {
      embedder: fromMap(candidate.model, new Map(queries.map((query, i) => [query, asked.vectors[i] ?? []]))),
      index,
      k: paths.k,
      perPart: paths.perPart,
    };

    const recalls: number[] = [];
    const missed: string[] = [];
    for (const fixture of fixtures) {
      const selection = await selectMenu(search, "eval", menu, searchQueries(fixture.history, fixture.message, sizes));
      const recall = searchRecall(fixture.expected, selection.items);
      if (recall !== null) {
        recalls.push(recall);
        if (recall < 1) missed.push(fixture.id);
      }
    }
    const average = recalls.reduce((sum, value) => sum + value, 0) / recalls.length;
    cells.push(` ${(average * 100).toFixed(1)}% | ${missed.length}${missed.length ? ` (${missed.join(", ")})` : ""} |`);
  }

  const counted = tokens > 0;
  const price = counted ? `$${cost.toFixed(5)}` : `$${EMBEDDING_MODELS[candidate.model].usdPerMillion} per 1M tokens`;
  console.log(
    `| ${candidate.model} | ${candidate.dimensions} |${cells.join("")} ${counted ? tokens : "not reported"} | ${price} |`,
  );
}
