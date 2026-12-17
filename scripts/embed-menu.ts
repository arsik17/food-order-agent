import { readFileSync, writeFileSync } from "node:fs";
import { config } from "../src/config.ts";
import { menuSchema } from "../src/domain/menu.ts";
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL } from "../src/llm/embeddings.ts";
import { createOpenAiEmbedder } from "../src/llm/openai-embedder.ts";
import { dishText, embeddingsPath } from "../src/retrieval/menu-embeddings.ts";

// embeds every dish once and keeps the vectors next to the menu: the seed and the evals read them from there,
// so neither needs the embeddings api. run it again after the menu changes
const MENUS = ["data/menu.json", "data/menu.large.json"];

if (!config.OPENAI_API_KEY) {
  throw new Error("OPENAI_API_KEY is not set");
}
const embedder = createOpenAiEmbedder(config.OPENAI_API_KEY);

for (const path of MENUS) {
  const menu = menuSchema.parse(JSON.parse(readFileSync(path, "utf8")));
  const result = await embedder.embed(menu.items.map(dishText), "document");
  // five digits are enough to keep the order of results and make the file several times smaller
  const vectors = Object.fromEntries(
    menu.items.map((item, index) => [item.id, (result.vectors[index] ?? []).map((value) => Number(value.toFixed(5)))]),
  );
  const out = embeddingsPath(path);
  writeFileSync(out, `${JSON.stringify({ model: EMBEDDING_MODEL, dimensions: EMBEDDING_DIMENSIONS, vectors })}\n`);
  console.log(`${out}: ${menu.items.length} dishes, ${result.tokens} tokens, $${result.costUsd}`);
}
