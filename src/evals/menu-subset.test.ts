import assert from "node:assert/strict";
import { test } from "node:test";
import type { MenuItem } from "../domain/menu.ts";
import type { Fixture } from "./fixture.ts";
import { menuSubset } from "./menu-subset.ts";

function dish(id: string): MenuItem {
  return { id, name: id, category: "test", price: 100, ingredients: [], removable: [], allergens: [] };
}

const menu = ["a", "b", "c", "d", "e", "f"].map(dish);
const fixture: Fixture = {
  id: "f1",
  tags: [],
  history: [],
  message: "e",
  customer: { allergies: [] },
  expected: { status: "order", items: [{ menu_item_id: "e", quantity: 1, removed_ingredients: [] }], notes: [] },
};

test("keeps every dish a fixture needs", () => {
  assert.ok(menuSubset(menu, [fixture], 2).some((item) => item.id === "e"));
});

test("has exactly the asked size and keeps menu order", () => {
  const subset = menuSubset(menu, [fixture], 4);
  assert.equal(subset.length, 4);
  assert.deepEqual(
    subset.map((item) => item.id),
    menu.filter((item) => subset.includes(item)).map((item) => item.id),
  );
});

test("gives the same menu every time", () => {
  assert.deepEqual(menuSubset(menu, [fixture], 3), menuSubset(menu, [fixture], 3));
});

test("refuses a size that cannot hold the needed dishes", () => {
  assert.throws(() => menuSubset(menu, [fixture], 0), /cannot hold/);
});
