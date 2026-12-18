import { readFileSync } from "node:fs";
import { config } from "../src/config.ts";
import type { DialogMessage } from "../src/domain/dialog.ts";
import { menuSchema } from "../src/domain/menu.ts";
import { createCachedEmbedder } from "../src/evals/cached-embedder.ts";
import { loadFixtures } from "../src/evals/fixture.ts";
import { searchRecall } from "../src/evals/run.ts";
import { createOpenAiEmbedder } from "../src/llm/openai-embedder.ts";
import { embeddingsPath, loadMenuEmbeddings } from "../src/retrieval/menu-embeddings.ts";
import { createMemoryIndex, type SearchQuery, searchQueries, selectMenu } from "../src/retrieval/menu-search.ts";

// measures only the search: did the dishes the answer needs reach the model. no llm is called,
// and fixture queries come from the embeddings cache, so a run costs nothing after the first one

type Sizes = { k: number; perPart: number };
type QueryBuilder = (history: DialogMessage[], message: string, sizes: Sizes) => SearchQuery[];

// the whole message gets k dishes, every other query perPart
function sized(texts: string[], sizes: Sizes): SearchQuery[] {
  return texts.map((text, index) => ({ text, k: index === 0 ? sizes.k : sizes.perPart }));
}

function withBotMessage(history: DialogMessage[], message: string): string {
  const lastBotMessage = history.findLast((entry) => entry.role === "bot")?.text;
  return lastBotMessage ? `${lastBotMessage}\n${message}` : message;
}

function customerTexts(history: DialogMessage[], message: string): string[] {
  return [...history.filter((entry) => entry.role === "customer").map((entry) => entry.text), message];
}

// every one and two word window of the customer's messages, newest first. needs no commas or conjunctions,
// so it works the same for voice text and for kazakh
function windows(history: DialogMessage[], message: string, cap: number): string[] {
  const found: string[] = [];
  for (const text of customerTexts(history, message).toReversed()) {
    const words = text
      .toLowerCase()
      .split(/[^\p{L}\p{N}-]+/u)
      .filter((word) => word.length > 1);
    for (let i = 0; i < words.length; i++) {
      found.push(words.slice(i, i + 2).join(" "));
      found.push(words[i] ?? "");
    }
  }
  return [...new Set(found.filter((window) => window.length > 2))].slice(0, cap);
}

const RUSSIAN_SPLIT = /,|;|\n|\+|\s+и\s+|\s+плюс\s+|\s+еще\s+|\s+ещё\s+/i;
const KAZAKH_SPLIT = /,|;|\n|\+|\s+и\s+|\s+плюс\s+|\s+еще\s+|\s+ещё\s+|\s+және\s+|\s+мен\s+|\s+пен\s+|\s+бен\s+/i;

// the list split by separators, the earlier approach of the bot
function split(separator: RegExp): QueryBuilder {
  return (history, message, sizes) => {
    const parts = customerTexts(history, message)
      .toReversed()
      .flatMap((text) => text.split(separator))
      .map((part) => part.trim())
      .filter((part) => part.length > 1);
    return sized([withBotMessage(history, message), ...new Set(parts)].slice(0, 9), sizes);
  };
}

const VARIANTS: Record<string, { queries: QueryBuilder; perPart: number }> = {
  "whole message": {
    queries: (history, message, sizes) => sized([withBotMessage(history, message)], sizes),
    perPart: 0,
  },
  "split by commas and и": { queries: split(RUSSIAN_SPLIT), perPart: 5 },
  "split, plus kazakh conjunctions": { queries: split(KAZAKH_SPLIT), perPart: 5 },
  "word windows, 12": {
    queries: (history, message, sizes) =>
      sized([withBotMessage(history, message), ...windows(history, message, 12)], sizes),
    perPart: 3,
  },
  "word windows of every message, 5 each": {
    queries: (history, message, sizes) =>
      sized([withBotMessage(history, message), ...windows(history, message, 20)], sizes),
    perPart: 5,
  },
  "5 per window of the latest message, 2 of earlier ones (the bot)": { queries: searchQueries, perPart: 5 },
};

// the small menu has 16 dishes, so it needs a small k for the search to choose anything at all
const MENUS = [
  { name: "large", menu: "data/menu.large.json", fixtures: "evals/fixtures-large", k: 20 },
  { name: "small", menu: "data/menu.json", fixtures: "evals/fixtures", k: 5 },
];

const embedder = createCachedEmbedder(
  config.OPENAI_API_KEY ? createOpenAiEmbedder(config.OPENAI_API_KEY) : null,
  "evals/embeddings-cache.json",
);

for (const paths of MENUS) {
  const menu = menuSchema.parse(JSON.parse(readFileSync(paths.menu, "utf8"))).items;
  const fixtures = loadFixtures(paths.fixtures, menu);
  const index = createMemoryIndex(menu, loadMenuEmbeddings(embeddingsPath(paths.menu), menu));
  console.log(`\n${paths.name} menu, ${menu.length} dishes, k=${paths.k}\n`);
  console.log("| Variant | Recall | Missed fixtures | Dishes shown | In a dialog | Queries per message |");
  console.log("|---|---|---|---|---|---|");

  for (const [name, variant] of Object.entries(VARIANTS)) {
    const rows = [];
    for (const fixture of fixtures) {
      const sizes = { k: paths.k, perPart: variant.perPart };
      const queries = variant.queries(fixture.history, fixture.message, sizes);
      const selection = await selectMenu({ embedder, index, ...sizes }, "eval", menu, queries);
      rows.push({
        id: fixture.id,
        dialog: fixture.history.length > 0,
        queries: queries.length,
        shown: selection.items.length,
        recall: searchRecall(fixture.expected, selection.items),
      });
    }
    const scored = rows.filter((row) => row.recall !== null);
    const average = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
    const missed = scored.filter((row) => (row.recall ?? 1) < 1).map((row) => row.id);
    console.log(
      `| ${name} | ${(average(scored.map((row) => row.recall ?? 0)) * 100).toFixed(1)}% | ${missed.length}${missed.length ? ` (${missed.join(", ")})` : ""} | ${Math.round(average(rows.map((row) => row.shown)))} | ${Math.round(average(rows.filter((row) => row.dialog).map((row) => row.shown)))} | ${average(rows.map((row) => row.queries)).toFixed(1)} |`,
    );
  }
}
embedder.save();
