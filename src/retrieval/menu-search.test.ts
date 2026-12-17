import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { MenuItem } from "../domain/menu.ts";
import type { Embedder } from "../llm/embeddings.ts";
import { createMemoryIndex, searchQueries, selectMenu } from "./menu-search.ts";

function dish(id: string): MenuItem {
  return { id, name: id, category: "test", price: 100, ingredients: [], removable: [], allergens: [] };
}

const menu = [dish("ayran"), dish("margherita"), dish("pepperoni")];
const embeddings = {
  model: "text-embedding-3-large" as const,
  dimensions: 256 as const,
  vectors: { pepperoni: [0.8, 0.5], ayran: [0.1, 0.9], margherita: [0.7, 0.6] },
};

// gives each text a fixed vector, so no embeddings api is called
function fakeEmbedder(vectors: Record<string, number[]>): Embedder & { texts: string[][] } {
  const texts: string[][] = [];
  return {
    provider: "openai",
    model: "text-embedding-3-large",
    texts,
    embed: async (batch) => {
      texts.push(batch);
      return { vectors: batch.map((text) => vectors[text] ?? [0, 0]), tokens: 5, latencyMs: 1, costUsd: 0.0000001 };
    },
  };
}

describe("selectMenu", () => {
  test("keeps the k closest dishes in menu order", async () => {
    const index = createMemoryIndex(menu, embeddings);
    const embedder = fakeEmbedder({ пицца: [0.9, 0.4] });
    const selection = await selectMenu({ embedder, index, k: 2, perPart: 1 }, "demo", menu, ["пицца"]);
    assert.deepEqual(
      selection.items.map((item) => item.id),
      ["margherita", "pepperoni"],
    );
  });

  test("reports the embedding call so it can be logged", async () => {
    const index = createMemoryIndex(menu, embeddings);
    const embedder = fakeEmbedder({ айран: [0.1, 0.9] });
    const selection = await selectMenu({ embedder, index, k: 1, perPart: 1 }, "demo", menu, ["айран"]);
    assert.equal(selection.embedding?.tokens, 5);
  });

  test("joins what every part of a list found, in one embeddings call", async () => {
    const embedder = fakeEmbedder({ "пепперони и айран": [0.9, 0.4], пепперони: [0.8, 0.5], айран: [0.1, 0.9] });
    const index = createMemoryIndex(menu, embeddings);
    const selection = await selectMenu({ embedder, index, k: 1, perPart: 1 }, "demo", menu, [
      "пепперони и айран",
      "пепперони",
      "айран",
    ]);
    assert.deepEqual(
      selection.items.map((item) => item.id),
      ["ayran", "pepperoni"],
    );
    assert.equal(embedder.texts.length, 1);
  });
});

describe("searchQueries", () => {
  test("adds the bot's last message, so a short answer still finds its dishes", () => {
    const history = [
      { role: "customer" as const, text: "плов" },
      { role: "bot" as const, text: "Ваш заказ: Плов x1" },
    ];
    assert.equal(searchQueries(history, "да")[0], "Ваш заказ: Плов x1\nда");
  });

  test("keeps searching the customer's earlier items after a bot question", () => {
    const history = [
      { role: "customer" as const, text: "крылышки и колу" },
      { role: "bot" as const, text: "Уточните: Куриные крылышки или Острые крылышки?" },
    ];
    assert.ok(searchQueries(history, "острые").includes("колу"));
  });

  test("is the message alone when it is one short word", () => {
    assert.deepEqual(searchQueries([], "плов"), ["плов"]);
  });

  test("searches every word and pair of words, so a list needs no commas", () => {
    const queries = searchQueries([], "три чизбургера две колы");
    for (const expected of ["три чизбургера две колы", "колы", "две колы", "чизбургера"]) {
      assert.ok(queries.includes(expected), expected);
    }
  });

  test("works the same for a kazakh list", () => {
    assert.ok(searchQueries([], "үш манты мен айран").includes("манты"));
  });

  test("searches the newest message first and keeps at most 20 windows", () => {
    const history = [{ role: "customer" as const, text: Array.from({ length: 40 }, (_, i) => `слово${i}`).join(" ") }];
    const queries = searchQueries(history, "колу и фри");
    assert.equal(queries.length, 1 + 20);
    assert.deepEqual(queries.slice(1, 4), ["колу фри", "колу", "фри"]);
    assert.equal(new Set(queries).size, queries.length);
  });
});
