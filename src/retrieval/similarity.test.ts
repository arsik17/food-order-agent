import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { cosineSimilarity, topK } from "./similarity.ts";

// floating point gives 0.9999999999999998 instead of 1, so numbers are compared with a small tolerance
function assertClose(actual: number, expected: number, tolerance = 1e-9) {
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} is not close to ${expected}`);
}

describe("cosineSimilarity", () => {
  test("is 1 for vectors that point the same way, whatever their length", () => {
    assertClose(cosineSimilarity([1, 2], [2, 4]), 1);
  });

  test("is 0 for vectors at a right angle", () => {
    assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  });

  test("is -1 for opposite vectors", () => {
    assertClose(cosineSimilarity([1, 1], [-1, -1]), -1);
  });

  test("matches the worked example", () => {
    // pizza with sausage and pepperoni point almost the same way
    assertClose(cosineSimilarity([0.9, 0.4], [0.8, 0.5]), 0.99, 0.01);
  });

  test("is 0 for an empty vector instead of dividing by zero", () => {
    assert.equal(cosineSimilarity([0, 0], [1, 1]), 0);
  });

  test("refuses vectors of different length", () => {
    assert.throws(() => cosineSimilarity([1, 2], [1, 2, 3]), /differ in length/);
  });
});

describe("topK", () => {
  const items = [
    { item: "pepperoni", vector: [0.8, 0.5] },
    { item: "ayran", vector: [0.1, 0.9] },
    { item: "margherita", vector: [0.7, 0.6] },
  ];

  test("returns the closest items first", () => {
    const found = topK([0.9, 0.4], items, 2).map((entry) => entry.item);
    assert.deepEqual(found, ["pepperoni", "margherita"]);
  });

  test("returns everything when k is larger than the list", () => {
    assert.equal(topK([0.9, 0.4], items, 10).length, 3);
  });

  test("keeps the score so a caller can see how close each item is", () => {
    const [best] = topK([0.8, 0.5], items, 1);
    assert.equal(best?.item, "pepperoni");
    assertClose(best?.score ?? 0, 1);
  });
});
