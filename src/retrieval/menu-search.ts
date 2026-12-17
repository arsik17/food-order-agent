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
  k: number;
};

export type MenuSelection = {
  items: MenuItem[];
  // the embedding call is paid too, so it goes to the log. null when the whole menu is used
  embedding: { tokens: number; latencyMs: number; costUsd: number } | null;
};

// "да" or "убери колу" finds nothing on its own, so the bot's last message, which names the dishes,
// is searched together with the customer's answer
export function searchQuery(lastBotMessage: string | null, message: string): string {
  return lastBotMessage ? `${lastBotMessage}\n${message}` : message;
}

export async function selectMenu(
  search: MenuSearch,
  restaurantId: string,
  menu: MenuItem[],
  query: string,
): Promise<MenuSelection> {
  const result = await search.embedder.embed([query]);
  const ids = new Set(await search.index.search(restaurantId, result.vectors[0] ?? [], search.k));
  return {
    // kept in menu order, so the same dishes always give the same prompt
    items: menu.filter((item) => ids.has(item.id)),
    embedding: { tokens: result.tokens, latencyMs: result.latencyMs, costUsd: result.costUsd },
  };
}
