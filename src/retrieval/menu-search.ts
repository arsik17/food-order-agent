import type { MenuItem } from "../domain/menu.ts";
import type { Embedder } from "../llm/embeddings.ts";
import type { MenuEmbeddings } from "./menu-embeddings.ts";
import { topK } from "./similarity.ts";

// finds the dishes closest to a query vector. postgres does it for the bot, memory for tests and evals
export interface MenuIndex {
  search(restaurantId: string, vector: number[], k: number): Promise<string[]>;
}

export function createMemoryIndex(menu: MenuItem[], embeddings: MenuEmbeddings): MenuIndex {
  const items = menu.map((item) => ({ item: item.id, vector: embeddings.vectors[item.id] ?? [] }));
  return {
    search: async (_restaurantId, vector, k) => topK(vector, items, k).map((entry) => entry.item),
  };
}

export type MenuSearch = {
  embedder: Embedder;
  index: MenuIndex;
  // dishes found for the whole message
  k: number;
  // dishes found for each part of a list, added to those
  perPart: number;
};

export type MenuSelection = {
  items: MenuItem[];
  // the embedding call is paid too, so it goes to the log. null when the whole menu is used
  embedding: { tokens: number; latencyMs: number; costUsd: number } | null;
};

// "пепперони и колу" as one query finds pizzas and loses the cola, so every part of a list is searched too.
// a wrong split, like "пицца с курицей и грибами", only adds a few dishes: the whole message is still searched
const LIST_SEPARATOR = /,|;|\n|\+|\s+и\s+|\s+плюс\s+|\s+еще\s+|\s+ещё\s+/i;
// a real order has a few items. without a cap a message of commas would turn into hundreds of searches
const MAX_PARTS = 8;

// "да" or "убери колу" finds nothing on its own, so the bot's last message, which names the dishes,
// is searched together with the customer's answer
export function searchQueries(lastBotMessage: string | null, message: string): string[] {
  const whole = lastBotMessage ? `${lastBotMessage}\n${message}` : message;
  const parts = [
    ...new Set(
      message
        .split(LIST_SEPARATOR)
        .map((part) => part.trim())
        .filter((part) => part.length > 1),
    ),
  ].slice(0, MAX_PARTS);
  return parts.length > 1 ? [whole, ...parts] : [whole];
}

export async function selectMenu(
  search: MenuSearch,
  restaurantId: string,
  menu: MenuItem[],
  queries: string[],
): Promise<MenuSelection> {
  // one api call for all queries
  const result = await search.embedder.embed(queries);
  const found = await Promise.all(
    result.vectors.map((vector, index) =>
      search.index.search(restaurantId, vector, index === 0 ? search.k : search.perPart),
    ),
  );
  const ids = new Set(found.flat());
  return {
    // kept in menu order, so the same dishes always give the same prompt
    items: menu.filter((item) => ids.has(item.id)),
    embedding: { tokens: result.tokens, latencyMs: result.latencyMs, costUsd: result.costUsd },
  };
}
