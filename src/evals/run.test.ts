import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Decision } from "../domain/order.ts";
import { assess } from "./run.ts";

const plov: Decision = {
  status: "order",
  items: [{ menu_item_id: "plov", quantity: 1, removed_ingredients: [] }],
  notes: [],
};

describe("assess", () => {
  test("a right order that dropped the question is missed_question", () => {
    assert.equal(assess(plov, plov, { expected: true, actual: false }).verdict, "missed_question");
  });

  test("a right order that kept the question is ok", () => {
    assert.equal(assess(plov, plov, { expected: true, actual: true }).verdict, "ok");
  });

  test("the question is not checked when the fixture does not ask for it", () => {
    assert.equal(assess(plov, plov, { expected: undefined, actual: true }).verdict, "ok");
  });

  test("a wrong order stays wrong whatever the question", () => {
    const cola: Decision = { ...plov, items: [{ menu_item_id: "drink_cola", quantity: 1, removed_ingredients: [] }] };
    assert.equal(assess(cola, plov, { expected: true, actual: true }).verdict, "wrong_items");
  });
});
