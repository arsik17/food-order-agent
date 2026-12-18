import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { parseConfig } from "./env.ts";

const base = { DATABASE_URL: "postgresql://x", ANTHROPIC_API_KEY: "key" };
const secret = "s".repeat(32);

describe("parseConfig", () => {
  test("lets a local server run with nothing else set", () => {
    assert.equal(parseConfig(base).HOST, "127.0.0.1");
  });

  test("needs a budget and refuses the test route when the server is public", () => {
    assert.throws(() => parseConfig({ ...base, HOST: "0.0.0.0" }), /DAILY_BUDGET_USD/);
    assert.throws(
      () => parseConfig({ ...base, HOST: "0.0.0.0", DAILY_BUDGET_USD: "1", ENABLE_TEST_ROUTE: "true" }),
      /ENABLE_TEST_ROUTE/,
    );
  });

  test("needs a webhook secret for a public telegram bot, but not for local polling", () => {
    assert.doesNotThrow(() => parseConfig({ ...base, TELEGRAM_BOT_TOKEN: "t" }));
    assert.throws(
      () => parseConfig({ ...base, HOST: "0.0.0.0", DAILY_BUDGET_USD: "1", TELEGRAM_BOT_TOKEN: "t" }),
      /TELEGRAM_WEBHOOK_SECRET/,
    );
  });

  test("needs the crm address and key for the worker, and https when public", () => {
    assert.throws(() => parseConfig({ ...base, RUN_CRM_WORKER: "true" }), /CRM_WEBHOOK_URL/);
    const crm = { RUN_CRM_WORKER: "true", CRM_WEBHOOK_SECRET: secret };
    assert.doesNotThrow(() => parseConfig({ ...base, ...crm, CRM_WEBHOOK_URL: "http://localhost:4000/deals" }));
    assert.throws(
      () =>
        parseConfig({
          ...base,
          ...crm,
          HOST: "0.0.0.0",
          DAILY_BUDGET_USD: "1",
          CRM_WEBHOOK_URL: "http://crm.example/deals",
        }),
      /https/,
    );
  });
});
