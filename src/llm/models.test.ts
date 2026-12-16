import assert from "node:assert/strict";
import { test } from "node:test";
import { costUsd } from "./models.ts";

const noCache = { cacheReadTokens: 0, cacheWriteTokens: 0 };

test("prices input and output per million tokens", () => {
  assert.equal(costUsd("claude-sonnet-5-5", { inputTokens: 1_000_000, outputTokens: 100_000, ...noCache }), 3);
});

test("cache reads are much cheaper than plain input", () => {
  const plain = costUsd("claude-opus-5-5", { inputTokens: 3000, outputTokens: 0, ...noCache });
  const cached = costUsd("claude-opus-5-5", {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 3000,
    cacheWriteTokens: 0,
  });
  assert.equal(plain, 0.012);
  assert.equal(cached, 0.0006);
});

test("a cache write costs more than plain input", () => {
  const write = costUsd("claude-haiku-5-5", {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 1_000_000,
  });
  assert.equal(write, 0.125);
});
