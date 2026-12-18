import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Decision, RequestedItem } from "../domain/order.ts";
import { score } from "./score.ts";

function line(id: string, quantity = 1, removed: string[] = []): RequestedItem {
  return { menu_item_id: id, quantity, removed_ingredients: removed };
}

function order(items: RequestedItem[], notes: Extract<Decision, { status: "order" }>["notes"] = []): Decision {
  return { status: "order", items, notes };
}

describe("score: status", () => {
  test("same decision is ok", () => {
    const decision = order([line("pizza_margherita", 2), line("drink_cola")]);
    assert.equal(score(decision, decision), "ok");
  });

  test("statuses without data are ok when they match", () => {
    assert.equal(score({ status: "confirm", has_question: false }, { status: "confirm", has_question: false }), "ok");
    assert.equal(score({ status: "not_order" }, { status: "not_order" }), "ok");
  });

  test("a confirm that loses the question is missed_question", () => {
    assert.equal(
      score({ status: "confirm", has_question: false }, { status: "confirm", has_question: true }),
      "missed_question",
    );
  });

  test("different status is wrong_status", () => {
    assert.equal(score({ status: "not_order" }, order([line("plov")])), "wrong_status");
    assert.equal(score({ status: "confirm", has_question: false }, { status: "cancel" }), "wrong_status");
  });

  test("clarify with a different reason is wrong_status", () => {
    const actual: Decision = { status: "clarify", reason: "ambiguous_item", candidates: ["plov", "fries"] };
    const expected: Decision = { status: "clarify", reason: "not_in_menu", absent_items: ["шаурма"] };
    assert.equal(score(actual, expected), "wrong_status");
  });
});

describe("score: order", () => {
  test("order of lines does not matter", () => {
    assert.equal(score(order([line("drink_cola"), line("plov")]), order([line("plov"), line("drink_cola")])), "ok");
  });

  test("a missing or extra dish is wrong_items", () => {
    assert.equal(score(order([line("plov")]), order([line("plov"), line("drink_cola")])), "wrong_items");
    assert.equal(score(order([line("plov"), line("fries")]), order([line("plov")])), "wrong_items");
  });

  test("right dishes with a wrong count is wrong_quantity", () => {
    assert.equal(score(order([line("pizza_margherita", 3)]), order([line("pizza_margherita", 2)])), "wrong_quantity");
  });

  test("a wrong removed ingredient is wrong_modifiers", () => {
    assert.equal(
      score(order([line("burger_classic", 1, [])]), order([line("burger_classic", 1, ["лук"])])),
      "wrong_modifiers",
    );
  });

  test("the same dish on two lines with different changes", () => {
    const expected = order([line("pizza_margherita", 1), line("pizza_margherita", 1, ["базилик"])]);
    assert.equal(score(order([line("pizza_margherita", 1, ["базилик"]), line("pizza_margherita", 1)]), expected), "ok");
    assert.equal(score(order([line("pizza_margherita", 2)]), expected), "wrong_items");
  });

  test("different notes are wrong_modifiers", () => {
    const note = { type: "ingredient_not_present" as const, menu_item_id: "pizza_margherita", ingredient: "лук" };
    assert.equal(
      score(order([line("pizza_margherita")]), order([line("pizza_margherita")], [note])),
      "wrong_modifiers",
    );
  });
});

describe("score: clarify", () => {
  test("candidates in another order are ok", () => {
    const actual: Decision = {
      status: "clarify",
      reason: "ambiguous_item",
      candidates: ["pizza_pesto_chicken", "pizza_chicken_bbq"],
    };
    const expected: Decision = {
      status: "clarify",
      reason: "ambiguous_item",
      candidates: ["pizza_chicken_bbq", "pizza_pesto_chicken"],
    };
    assert.equal(score(actual, expected), "ok");
  });

  test("different candidates are wrong_candidates", () => {
    const actual: Decision = {
      status: "clarify",
      reason: "ambiguous_item",
      candidates: ["burger_classic", "burger_chicken"],
    };
    const expected: Decision = {
      status: "clarify",
      reason: "ambiguous_item",
      candidates: ["pizza_chicken_bbq", "pizza_pesto_chicken"],
    };
    assert.equal(score(actual, expected), "wrong_candidates");
  });

  test("allergen conflict on another dish is wrong_items", () => {
    const actual: Decision = {
      status: "clarify",
      reason: "allergen_conflict",
      menu_item_id: "drink_ayran",
      allergens: ["milk"],
      candidates: [],
      kept_items: [],
    };
    const expected: Decision = {
      status: "clarify",
      reason: "allergen_conflict",
      menu_item_id: "salad_caesar",
      allergens: ["milk"],
      candidates: [],
      kept_items: [],
    };
    assert.equal(score(actual, expected), "wrong_items");
  });

  test("allergen conflict for another allergen is wrong_allergens", () => {
    const actual: Decision = {
      status: "clarify",
      reason: "allergen_conflict",
      menu_item_id: "salad_caesar",
      allergens: ["milk"],
      candidates: [],
      kept_items: [],
    };
    const expected: Decision = {
      status: "clarify",
      reason: "allergen_conflict",
      menu_item_id: "salad_caesar",
      allergens: ["fish"],
      candidates: [],
      kept_items: [],
    };
    assert.equal(score(actual, expected), "wrong_allergens");
  });

  test("a dish lost from what stays is wrong_items", () => {
    const conflict = (kept: RequestedItem[]): Decision => ({
      status: "clarify",
      reason: "allergen_conflict",
      menu_item_id: "drink_ayran",
      allergens: ["milk"],
      candidates: [],
      kept_items: kept,
    });
    assert.equal(score(conflict([]), conflict([line("plov")])), "wrong_items");
    assert.equal(score(conflict([line("plov")]), conflict([line("plov")])), "ok");
  });

  test("absent items are compared by count, not by wording", () => {
    const actual: Decision = { status: "clarify", reason: "not_in_menu", absent_items: ["шаурму большую"] };
    const expected: Decision = { status: "clarify", reason: "not_in_menu", absent_items: ["шаурма большая"] };
    assert.equal(score(actual, expected), "ok");
    assert.equal(score({ ...actual, absent_items: ["шаурма", "суши"] }, expected), "wrong_absent_items");
  });

  test("unknown allergies are compared by count, not by wording", () => {
    const actual: Decision = { status: "clarify", reason: "unknown_allergy", allergies: ["клубнику"] };
    const expected: Decision = { status: "clarify", reason: "unknown_allergy", allergies: ["клубника"] };
    assert.equal(score(actual, expected), "ok");
    assert.equal(score({ ...actual, allergies: ["клубника", "киви"] }, expected), "wrong_allergens");
  });
});

describe("score an address", () => {
  const expected = { status: "address" as const, address: "Абая 10, кв 5", district: "Медеуский", has_question: false };

  test("accepts the same numbers written another way", () => {
    assert.equal(score({ ...expected, address: "ул. Абая, дом 10, квартира 5" }, expected), "ok");
  });

  test("catches a wrong district and a lost flat number", () => {
    assert.equal(score({ ...expected, district: "Алмалинский" }, expected), "wrong_district");
    assert.equal(score({ ...expected, address: "Абая 10" }, expected), "wrong_address");
  });
});
