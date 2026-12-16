import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Decision } from "../domain/order.ts";
import { isCritical } from "./severity.ts";

const plov: Decision = {
  status: "order",
  items: [{ menu_item_id: "plov", quantity: 1, removed_ingredients: [] }],
  notes: [],
};
const ayranConflict: Decision = {
  status: "clarify",
  reason: "allergen_conflict",
  menu_item_id: "drink_ayran",
  allergens: ["milk"],
  candidates: ["drink_cola", "drink_water"],
  kept_items: [],
};

describe("isCritical", () => {
  test("a confirm the customer did not give is critical", () => {
    assert.equal(isCritical({ status: "confirm", has_question: false }, { status: "not_order" }), true);
    assert.equal(isCritical({ status: "confirm", has_question: false }, ayranConflict), true);
  });

  test("a cancel the customer did not ask for is critical", () => {
    assert.equal(isCritical({ status: "cancel" }, plov), true);
  });

  test("an order that slips past an allergy is critical", () => {
    assert.equal(isCritical(plov, ayranConflict), true);
    assert.equal(isCritical(plov, { status: "clarify", reason: "unknown_allergy", allergies: ["клубника"] }), true);
  });

  test("an extra question is not critical", () => {
    assert.equal(
      isCritical({ status: "clarify", reason: "unknown_allergy", allergies: ["арахис"] }, ayranConflict),
      false,
    );
    assert.equal(
      isCritical({ status: "clarify", reason: "ambiguous_item", candidates: ["plov", "fries"] }, plov),
      false,
    );
  });

  test("a wrong dish in an order is not critical, the customer sees it before confirming", () => {
    const burger: Decision = {
      status: "order",
      items: [{ menu_item_id: "burger_classic", quantity: 2, removed_ingredients: [] }],
      notes: [],
    };
    assert.equal(
      isCritical(burger, {
        status: "clarify",
        reason: "ambiguous_item",
        candidates: ["burger_classic", "burger_chicken"],
      }),
      false,
    );
  });

  test("a right answer is never critical", () => {
    assert.equal(
      isCritical({ status: "confirm", has_question: false }, { status: "confirm", has_question: false }),
      false,
    );
    assert.equal(isCritical(ayranConflict, ayranConflict), false);
  });
});
