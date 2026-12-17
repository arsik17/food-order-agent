import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { after, describe, test } from "node:test";
import { loadMenu, searchMenu } from "./menu-repo.ts";
import { testDb } from "./test-support.ts";

const db = testDb();
after(() => db.end());
const MODEL = "text-embedding-3-large";
const vectors: Record<string, number[]> = JSON.parse(readFileSync("data/menu.large.embeddings.json", "utf8")).vectors;

function vectorOf(id: string): number[] {
  const vector = vectors[id];
  if (!vector) {
    throw new Error(`no vector for ${id}`);
  }
  return vector;
}

describe("loadMenu", () => {
  test("leaves out a dish that is not available", async () => {
    await db.query("update menu_items set is_available = false where id = 'plov'");
    try {
      const menu = await loadMenu(db, "demo-almaty");
      assert.ok(!menu.some((item) => item.id === "plov"));
    } finally {
      await db.query("update menu_items set is_available = true where id = 'plov'");
    }
  });
});

describe("searchMenu", () => {
  test("finds the closest dishes for every query, each with its own k", async () => {
    const found = await searchMenu(db, "demo-almaty-large", MODEL, [
      { vector: vectorOf("big_hot_plov"), k: 2 },
      { vector: vectorOf("big_drink_cola"), k: 1 },
    ]);
    assert.ok(found.includes("big_hot_plov"));
    assert.ok(found.includes("big_drink_cola"));
    assert.equal(found.length, 3);
  });

  test("searches only the asked restaurant", async () => {
    const found = await searchMenu(db, "demo-almaty", MODEL, [{ vector: vectorOf("big_hot_plov"), k: 3 }]);
    assert.ok(found.every((id) => !id.startsWith("big_")));
  });

  test("always returns a dish without a vector, so a new dish is never hidden", async () => {
    await db.query(
      `insert into menu_items (id, restaurant_id, name, category, price, ingredients, removable, allergens)
       values ('big_test_samsa', 'demo-almaty-large', 'Самса', 'hot', 900, array['тесто'], '{}', array['gluten']::text[])`,
    );
    try {
      const found = await searchMenu(db, "demo-almaty-large", MODEL, [{ vector: vectorOf("big_drink_cola"), k: 1 }]);
      assert.ok(found.includes("big_test_samsa"));
    } finally {
      await db.query("delete from menu_items where id = 'big_test_samsa'");
    }
  });

  test("returns the whole menu when the vectors were made by another model", async () => {
    const found = await searchMenu(db, "demo-almaty-large", "text-embedding-3-small", [
      { vector: vectorOf("big_hot_plov"), k: 1 },
    ]);
    const menu = await loadMenu(db, "demo-almaty-large");
    assert.equal(found.length, menu.length);
  });

  test("refuses a vector without the model name that made it", async () => {
    await assert.rejects(
      db.query("update menu_items set embedding_model = null where id = 'big_hot_plov'"),
      /embedding_model/,
    );
  });
});
