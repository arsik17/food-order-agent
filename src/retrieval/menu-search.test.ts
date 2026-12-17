import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { MenuItem } from "../domain/menu.ts";
import type { Embedder } from "../llm/embeddings.ts";
import { createMemoryIndex, searchQuery, selectMenu } from "./menu-search.ts";

function dish(id: string): MenuItem {
  return { id, name: id, category: "test", price: 100, ingredients: [], removable: [], allergens: [] };
}

const menu = [dish("ayran"), dish("margherita"), dish("pepperoni")];
const embeddings = {
  model: "text-embedding-3-small" as const,
  dimensions: 256 as const,
  vectors: { pepperoni: [0.8, 0.5], ayran: [0.1, 0.9], margherita: [0.7, 0.6] },
};

// returns a fixed vector, so no embeddings api is called
function fakeEmbedder(vector: number[]): Embedder & { texts: string[][] } {
  const texts: string[][] = [];
  return {
    provider: "openai",
    model: "text-embedding-3-small",
    texts,
    embed: async (batch) => {
      texts.push(batch);
      return { vectors: [vector], tokens: 5, latencyMs: 1, costUsd: 0.0000001 };
    },
  };
}

describe("selectMenu", () => {
  test("keeps the k closest dishes in menu order", async () => {
    const index = createMemoryIndex(menu, embeddings);
    const selection = await selectMenu({ embedder: fakeEmbedder([0.9, 0.4]), index, k: 2 }, "demo", menu, "пицца");
    assert.deepEqual(
      selection.items.map((item) => item.id),
      ["margherita", "pepperoni"],
    );
  });

  test("reports the embedding call so it can be logged", async () => {
    const index = createMemoryIndex(menu, embeddings);
    const selection = await selectMenu({ embedder: fakeEmbedder([0.1, 0.9]), index, k: 1 }, "demo", menu, "айран");
    assert.equal(selection.embedding?.tokens, 5);
  });

  test("sends the query text to the embedder", async () => {
    const embedder = fakeEmbedder([0.1, 0.9]);
    await selectMenu({ embedder, index: createMemoryIndex(menu, embeddings), k: 1 }, "demo", menu, "айран");
    assert.deepEqual(embedder.texts, [["айран"]]);
  });
});

describe("searchQuery", () => {
  test("adds the bot's last message, so a short answer still finds its dishes", () => {
    assert.equal(searchQuery("Ваш заказ: Плов x1", "да"), "Ваш заказ: Плов x1\nда");
  });

  test("is the message alone at the start of a conversation", () => {
    assert.equal(searchQuery(null, "плов"), "плов");
  });
});
