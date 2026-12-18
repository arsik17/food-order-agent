import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { type Allergen, type MenuItem, menuSchema } from "./menu.ts";
import { type CustomerRequest, decideOrder, orderTotal } from "./order.ts";

const menu = menuSchema.parse(JSON.parse(readFileSync("data/menu.json", "utf8"))).items;

function order(
  items: [id: string, quantity: number, removed?: string[]][],
  allergies: Allergen[] = [],
): CustomerRequest {
  return {
    status: "order",
    items: items.map(([menu_item_id, quantity, removed = []]) => ({
      menu_item_id,
      quantity,
      removed_ingredients: removed,
    })),
    allergies,
    other_allergies: [],
    has_question: false,
  };
}

describe("decideOrder", () => {
  test("passes a plain order through with no notes", () => {
    const decision = decideOrder(
      order([
        ["pizza_margherita", 2],
        ["drink_cola", 1],
      ]),
      menu,
      [],
    );
    assert.deepEqual(decision, {
      status: "order",
      items: [
        { menu_item_id: "pizza_margherita", quantity: 2, removed_ingredients: [] },
        { menu_item_id: "drink_cola", quantity: 1, removed_ingredients: [] },
      ],
      notes: [],
    });
  });

  test("keeps an ingredient that can be removed", () => {
    const decision = decideOrder(order([["pizza_chicken_bbq", 1, ["красный лук"]]]), menu, []);
    assert.equal(decision.status, "order");
    assert.deepEqual(decision.status === "order" && decision.items[0]?.removed_ingredients, ["красный лук"]);
  });

  test("turns an ingredient the item does not have into a note", () => {
    const decision = decideOrder(order([["pizza_margherita", 1, ["лук"]]]), menu, []);
    assert.deepEqual(decision, {
      status: "order",
      items: [{ menu_item_id: "pizza_margherita", quantity: 1, removed_ingredients: [] }],
      notes: [{ type: "ingredient_not_present", menu_item_id: "pizza_margherita", ingredient: "лук" }],
    });
  });

  test("turns an ingredient that cannot be removed into a note", () => {
    const decision = decideOrder(order([["plov", 1, ["рис"]]]), menu, []);
    assert.deepEqual(decision.status === "order" && decision.notes, [
      { type: "ingredient_not_removable", menu_item_id: "plov", ingredient: "рис" },
    ]);
  });

  test("offers the closest safe item when the profile allergy conflicts", () => {
    const decision = decideOrder(order([["pizza_pesto_chicken", 1]]), menu, ["nuts"]);
    assert.deepEqual(decision, {
      status: "clarify",
      reason: "allergen_conflict",
      menu_item_id: "pizza_pesto_chicken",
      allergens: ["nuts"],
      candidates: ["pizza_chicken_bbq"],
      kept_items: [],
    });
  });

  test("offers at most three substitutes, the closest in price first", () => {
    const drinks = Array.from({ length: 6 }, (_, i) => ({
      id: `drink_${i}`,
      name: `Напиток ${i}`,
      category: "drinks",
      price: 500 + i * 100,
      ingredients: [`вкус ${i}`],
      removable: [],
      allergens: [],
    }));
    const ayran: MenuItem = {
      id: "ayran",
      name: "Айран",
      category: "drinks",
      price: 800,
      ingredients: ["айран"],
      removable: [],
      allergens: ["milk"],
    };
    const decision = decideOrder(order([["ayran", 1]]), [ayran, ...drinks], ["milk"]);
    assert.ok(decision.status === "clarify" && decision.reason === "allergen_conflict");
    assert.deepEqual(decision.candidates, ["drink_3", "drink_2", "drink_4"]);
  });

  test("uses an allergy mentioned in the message, even with no safe alternative", () => {
    const decision = decideOrder(order([["salad_caesar", 1]], ["fish"]), menu, []);
    assert.deepEqual(decision, {
      status: "clarify",
      reason: "allergen_conflict",
      menu_item_id: "salad_caesar",
      allergens: ["fish"],
      candidates: [],
      kept_items: [],
    });
  });

  test("keeps the safe rest of the order", () => {
    const decision = decideOrder(
      order([
        ["plov", 1],
        ["drink_ayran", 1],
        ["fries", 2],
      ]),
      menu,
      ["milk"],
    );
    assert.deepEqual(decision.status === "clarify" && decision.reason === "allergen_conflict" && decision.kept_items, [
      { menu_item_id: "plov", quantity: 1, removed_ingredients: [] },
      { menu_item_id: "fries", quantity: 2, removed_ingredients: [] },
    ]);
  });

  test("offers every safe item of the category when none share ingredients", () => {
    const decision = decideOrder(order([["drink_ayran", 1]]), menu, ["milk"]);
    assert.deepEqual(decision.status === "clarify" && decision.reason === "allergen_conflict" && decision.candidates, [
      "drink_cola",
      "drink_water",
    ]);
  });

  test("drops unsafe candidates from an ambiguous request", () => {
    const request: CustomerRequest = {
      status: "ambiguous",
      candidates: ["pizza_chicken_bbq", "pizza_pesto_chicken"],
      allergies: ["nuts"],
      other_allergies: [],
      has_question: false,
    };
    assert.deepEqual(decideOrder(request, menu, []), {
      status: "clarify",
      reason: "ambiguous_item",
      candidates: ["pizza_chicken_bbq"],
    });
  });

  test("asks about an allergy it has no code for before anything else", () => {
    const request: CustomerRequest = {
      status: "order",
      items: [{ menu_item_id: "roll_philadelphia", quantity: 1, removed_ingredients: [] }],
      allergies: [],
      other_allergies: ["клубника"],
      has_question: false,
    };
    assert.deepEqual(decideOrder(request, menu, []), {
      status: "clarify",
      reason: "unknown_allergy",
      allergies: ["клубника"],
    });
  });

  test("passes not_in_menu and not_order through", () => {
    const notInMenu: CustomerRequest = {
      status: "not_in_menu",
      absent_items: ["шаурма"],
      allergies: [],
      other_allergies: [],
      has_question: false,
    };
    assert.deepEqual(decideOrder(notInMenu, menu, []), {
      status: "clarify",
      reason: "not_in_menu",
      absent_items: ["шаурма"],
    });
    assert.deepEqual(decideOrder({ status: "not_order" }, menu, []), { status: "not_order" });
  });

  test("throws on an id that is not in the menu", () => {
    assert.throws(() => decideOrder(order([["pizza_eel", 1]]), menu, []), /pizza_eel/);
  });
});

describe("orderTotal", () => {
  test("adds up price times quantity", () => {
    const items = [
      { menu_item_id: "plov", quantity: 2, removed_ingredients: [] },
      { menu_item_id: "drink_cola", quantity: 1, removed_ingredients: [] },
    ];
    assert.equal(orderTotal(items, menu), 2 * 2400 + 700);
  });
});
