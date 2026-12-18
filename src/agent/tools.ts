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

// a bare code like "confirmed" let the model guess the rest: once it told a customer the order was being cooked
const STATUS_MEANINGS: Record<string, string> = {
  pending: "shown to the customer, waiting for their yes, not confirmed yet",
  confirmed: "confirmed by the customer, being passed to the restaurant",
  sent_to_crm: "passed to the restaurant",
  crm_failed: "could not be passed to the restaurant, the customer should call the restaurant",
};
// a whole menu up to this size fits in one tool result. a larger one is returned as its categories,
// so the agent asks for one category or searches instead of reading hundreds of dishes
const WHOLE_MENU_LIMIT = 60;

export type ToolOptions = {
  // the clock the tools see, fixed in evals
  now?: () => Date;
  // finds dishes by meaning. without it the agent reads the menu by category
  searchMenu?: (query: string) => Promise<MenuItem[]>;
};

function dishes(items: MenuItem[]): string {
  return JSON.stringify(
    items.map(({ name, category, price, ingredients, allergens }) => ({
      name,
      category,
      price,
      ingredients,
      allergens,
    })),
  );
}

export function createTools(data: AgentData, scope: DialogScope, options: ToolOptions = {}): AgentTool[] {
  const now = options.now ?? (() => new Date());
  const menuInput = z.object({ category: z.string().optional() });
  const searchInput = z.object({ query: z.string().min(1).max(200) });

  const tools: AgentTool[] = [
    {
      name: "get_menu",
      description:
        "The restaurant's available dishes with category, price in tenge, ingredients and allergens. " +
        "Pass a category to get only that part. A large menu without a category comes back as its list of categories.",
      inputSchema: menuInput,
      async run(input) {
        const { category } = menuInput.parse(input);
        const menu = await data.loadMenu(scope.restaurantId);
        const categories = () =>
          [...Map.groupBy(menu, (item) => item.category)].map(([name, items]) => ({
            category: name,
            dishes: items.length,
          }));
        if (category) {
          const found = menu.filter((item) => item.category === category);
          // the model may guess a category in russian, so it is told the real ones instead of getting nothing
          return found.length > 0
            ? dishes(found)
            : JSON.stringify({
                note: `There is no category "${category}". Use one of these.`,
                categories: categories(),
              });
        }
        if (menu.length <= WHOLE_MENU_LIMIT) {
          return dishes(menu);
        }
        return JSON.stringify({
          note: "The menu is large. Call get_menu with one of these categories, or search_menu if it is available.",
          categories: categories(),
        });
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
      description:
        "The customer's latest order: what its status means, items, total and when it was made. " +
        "The bot does not track cooking or delivery, so it cannot say more than this status.",
      inputSchema: noInput,
      async run(input) {
        noInput.parse(input);
        const order = await data.latestOrder(scope);
        if (!order) {
          return "The customer has no orders yet.";
        }
        const { status, ...rest } = order;
        return JSON.stringify({ status: STATUS_MEANINGS[status] ?? status, ...rest });
      },
    },
  ];

  const { searchMenu } = options;
  if (searchMenu) {
    tools.push({
      name: "search_menu",
      description:
        'Finds dishes close in meaning to a short query, like "острое с курицей" or "что-нибудь сладкое", ' +
        "with price, ingredients and allergens. It finds by meaning, so check ingredients and allergens before " +
        "saying a dish fits: a search for a dish without something can still return dishes with it.",
      inputSchema: searchInput,
      async run(input) {
        const { query } = searchInput.parse(input);
        return dishes(await searchMenu(query));
      },
    });
  }
  return tools;
}
