import assert from "node:assert/strict";
import { test } from "node:test";
import { createDbPool } from "./pool.ts";

test("a dropped idle connection does not crash the process", async () => {
  const db = createDbPool("postgresql://nobody@127.0.0.1:1/none");
  assert.doesNotThrow(() => db.emit("error", new Error("connection terminated unexpectedly")));
  await db.end();
});
