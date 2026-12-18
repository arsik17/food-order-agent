import type { DialogMessage } from "../domain/dialog.ts";
import type { MenuItem } from "../domain/menu.ts";
import type { Embedder } from "../llm/embeddings.ts";
import type { MenuEmbeddings } from "./menu-embeddings.ts";
import { topK } from "./similarity.ts";

export type VectorQuery = { vector: number[]; k: number };

// finds the dishes closest to each query vector. postgres does it for the bot, memory for tests and evals.
// all queries of a message go in one call, so a long message is still one database round trip
export interface MenuIndex {
  search(restaurantId: string, queries: VectorQuery[]): Promise<string[]>;
}

export function createMemoryIndex(menu: MenuItem[], embeddings: MenuEmbeddings): MenuIndex {
  const items = menu.map((item) => ({ item: item.id, vector: embeddings.vectors[item.id] ?? [] }));
  return {
    search: async (_restaurantId, queries) =>
      queries.flatMap(({ vector, k }) => topK(vector, items, k).map((entry) => entry.item)),
  };
}

export type MenuSearch = {
  embedder: Embedder;
  index: MenuIndex;
  // dishes found for the whole message
  k: number;
  // dishes found for each word and pair of words, added to those
  perPart: number;
};

export type MenuSelection = {
  items: MenuItem[];
  // the embedding call is paid too, so it goes to the log. null when the whole menu is used
  embedding: { tokens: number; latencyMs: number; costUsd: number } | null;
};

// "пепперони и колу" as one query finds pizzas and loses the cola. every word and every pair of words is
// searched too: that needs no commas or conjunctions, so it works the same for voice text and for kazakh.
// measured with npm run eval:search: splitting by commas and "и" missed 3 of 77 large menu fixtures, windows none
const MAX_WINDOWS = 20;

// a text to search and how many dishes to take for it
export type SearchQuery = { text: string; k: number };

// dishes taken for each word window of an earlier message. with 5, as for the latest message, a long dialog
// showed the model 60 to 70 dishes out of 262; the dishes asked for earlier are already in the bot's last message
const PER_EARLIER_WINDOW = 2;

// "да" or "острые" finds nothing on its own, so the bot's last message, which names the dishes, is searched
// together with the customer's answer. the customer's earlier messages count too: "крылышки и колу",
// then "острые" still needs the cola. the newest message goes first, so the cap cuts the oldest words
export function searchQueries(
  history: DialogMessage[],
  message: string,
  sizes: Pick<MenuSearch, "k" | "perPart">,
): SearchQuery[] {
  const lastBotMessage = history.findLast((entry) => entry.role === "bot")?.text;
  const whole = lastBotMessage ? `${lastBotMessage}\n${message}` : message;
  const earlier = history.filter((entry) => entry.role === "customer").toReversed();
  const windows = [
    ...wordWindows(message).map((text) => ({ text, k: sizes.perPart })),
    ...earlier.flatMap((entry) => wordWindows(entry.text).map((text) => ({ text, k: PER_EARLIER_WINDOW }))),
  ];
  const seen = new Set([whole]);
  const unique = windows.filter((query) => {
    if (query.text.length <= 2 || seen.has(query.text)) {
      return false;
    }
    seen.add(query.text);
    return true;
  });
  return [{ text: whole, k: sizes.k }, ...unique.slice(0, MAX_WINDOWS)];
}

function wordWindows(text: string): string[] {
  const words = text
    .toLowerCase()
    .split(/[^\p{L}\p{N}-]+/u)
    .filter((word) => word.length > 1);
  return words.flatMap((word, i) => {
    const next = words[i + 1];
    return next ? [`${word} ${next}`, word] : [word];
  });
}

export async function selectMenu(
  search: MenuSearch,
  restaurantId: string,
  menu: MenuItem[],
  queries: SearchQuery[],
): Promise<MenuSelection> {
  // one api call for all queries
  const result = await search.embedder.embed(
    queries.map((query) => query.text),
    "query",
  );
  const found = await search.index.search(
    restaurantId,
    result.vectors.map((vector, index) => ({ vector, k: queries[index]?.k ?? search.perPart })),
  );
  const ids = new Set(found);
  return {
    // kept in menu order, so the same dishes always give the same prompt
    items: menu.filter((item) => ids.has(item.id)),
    embedding: { tokens: result.tokens, latencyMs: result.latencyMs, costUsd: result.costUsd },
  };
}
