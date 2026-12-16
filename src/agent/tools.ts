import { z } from "zod";
import type { MenuItem } from "../domain/menu.ts";
import type { RestaurantInfo } from "../domain/restaurant.ts";
import type { ToolDefinition } from "../llm/types.ts";
import type { DialogScope } from "../ordering/store.ts";

export type OrderSummary = {
  status: string;
  created_at: string;
  items: { name: string; quantity: number }[];
  total: number;
};

// what the agent's tools read. they only read: taking or changing an order stays with the order flow
export interface AgentData {
  loadMenu(restaurantId: string): Promise<MenuItem[]>;
  loadRestaurantInfo(restaurantId: string): Promise<RestaurantInfo>;
  latestOrder(scope: DialogScope): Promise<OrderSummary | null>;
}

export type AgentTool = ToolDefinition & {
  // the input comes from the model, so every tool checks it with its own schema and throws when it is wrong
  run(input: unknown): Promise<string>;
};

const noInput = z.object({});

export function createTools(data: AgentData, scope: DialogScope, now: () => Date = () => new Date()): AgentTool[] {
  const menuInput = z.object({ category: z.string().optional() });

  return [
    {
      name: "get_menu",
      description:
        "The restaurant's available dishes with category, price in tenge, ingredients and allergens. " +
        "Pass a category (pizza, rolls, burgers, hot, salads, sides, drinks) to get only that part.",
      inputSchema: menuInput,
      async run(input) {
        const { category } = menuInput.parse(input);
        const menu = await data.loadMenu(scope.restaurantId);
        const items = category ? menu.filter((item) => item.category === category) : menu;
        return JSON.stringify(
          items.map(({ name, category, price, ingredients, allergens }) => ({
            name,
            category,
            price,
            ingredients,
            allergens,
          })),
        );
      },
    },
    {
      name: "get_restaurant_info",
      description:
        "The restaurant's phone, opening hours, the local time right now, minimum order, payment methods, and the districts " +
        "the restaurant delivers to with delivery time in minutes and fee in tenge.",
      inputSchema: noInput,
      async run(input) {
        noInput.parse(input);
        const info = await data.loadRestaurantInfo(scope.restaurantId);
        const localTime = now().toLocaleTimeString("ru-RU", {
          timeZone: info.timezone,
          hour: "2-digit",
          minute: "2-digit",
        });
        return JSON.stringify({ ...info, local_time_now: localTime });
      },
    },
    {
      name: "get_order_status",
      description: "The customer's latest order: its status, items, total and when it was made.",
      inputSchema: noInput,
      async run(input) {
        noInput.parse(input);
        const order = await data.latestOrder(scope);
        return order ? JSON.stringify(order) : "The customer has no orders yet.";
      },
    },
  ];
}
