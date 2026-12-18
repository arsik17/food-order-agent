import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { menuSchema } from "../domain/menu.ts";
import { restaurantInfoSchema } from "../domain/restaurant.ts";
import { type AgentData, createTools } from "./tools.ts";

const smallMenu = menuSchema.parse(JSON.parse(readFileSync("data/menu.json", "utf8"))).items;
const largeMenu = menuSchema.parse(JSON.parse(readFileSync("data/menu.large.json", "utf8"))).items;
const restaurant = restaurantInfoSchema.parse(JSON.parse(readFileSync("data/restaurant.json", "utf8")));
const scope = { customerId: "customer-1", restaurantId: "demo-almaty" };

function data(menu: typeof smallMenu): AgentData {
  return { loadMenu: async () => menu, loadRestaurantInfo: async () => restaurant, latestOrder: async () => null };
}

function tool(tools: ReturnType<typeof createTools>, name: string) {
  const found = tools.find((entry) => entry.name === name);
  if (!found) {
    throw new Error(`no tool ${name}`);
  }
  return found;
}

describe("get_menu", () => {
  test("returns a small menu whole", async () => {
    const result = JSON.parse(await tool(createTools(data(smallMenu), scope), "get_menu").run({}));
    assert.equal(result.length, smallMenu.length);
  });

  test("returns a large menu as its categories, so the agent does not read hundreds of dishes", async () => {
    const result = JSON.parse(await tool(createTools(data(largeMenu), scope), "get_menu").run({}));
    assert.ok(Array.isArray(result.categories));
    assert.ok(result.categories.some((entry: { category: string }) => entry.category === "drinks"));
  });

  test("returns one category of a large menu", async () => {
    const result = JSON.parse(await tool(createTools(data(largeMenu), scope), "get_menu").run({ category: "soups" }));
    assert.ok(result.length > 0);
    assert.ok(result.every((dish: { category: string }) => dish.category === "soups"));
  });
});

describe("get_menu with a wrong category", () => {
  test("lists the real categories instead of returning nothing", async () => {
    const result = JSON.parse(await tool(createTools(data(largeMenu), scope), "get_menu").run({ category: "Супы" }));
    assert.ok(result.categories.some((entry: { category: string }) => entry.category === "soups"));
  });
});

describe("search_menu", () => {
  test("exists only when a search is given", () => {
    assert.ok(!createTools(data(largeMenu), scope).some((entry) => entry.name === "search_menu"));
    const withSearch = createTools(data(largeMenu), scope, { searchMenu: async () => [] });
    assert.ok(withSearch.some((entry) => entry.name === "search_menu"));
  });

  test("passes the query on and returns the dishes found", async () => {
    const queries: string[] = [];
    const tools = createTools(data(largeMenu), scope, {
      searchMenu: async (query) => {
        queries.push(query);
        return largeMenu.filter((item) => item.name.startsWith("Плов"));
      },
    });
    const result = JSON.parse(await tool(tools, "search_menu").run({ query: "плов" }));
    assert.deepEqual(queries, ["плов"]);
    assert.ok(result.length >= 1);
  });

  test("refuses an empty query from the model", async () => {
    const tools = createTools(data(largeMenu), scope, { searchMenu: async () => [] });
    await assert.rejects(tool(tools, "search_menu").run({ query: "" }));
  });
});

describe("get_order_status", () => {
  test("explains the status instead of giving the bare code", async () => {
    const withOrder: AgentData = {
      ...data(smallMenu),
      latestOrder: async () => ({
        status: "confirmed",
        created_at: "2026-12-18 14:02:00+05",
        items: [{ name: "Плов", quantity: 1 }],
        total: 2400,
      }),
    };
    const result = JSON.parse(await tool(createTools(withOrder, scope), "get_order_status").run({}));
    assert.equal(result.status, "confirmed by the customer, being passed to the restaurant");
    assert.equal(result.total, 2400);
  });
});
