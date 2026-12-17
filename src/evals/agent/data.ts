import type { AgentData, OrderSummary } from "../../agent/tools.ts";
import type { MenuItem } from "../../domain/menu.ts";
import type { RestaurantInfo } from "../../domain/restaurant.ts";

// the agent's tools read these instead of the database, so an eval run gives the same data every time
export function createFixtureData(
  menu: MenuItem[],
  restaurant: RestaurantInfo,
  latestOrder: OrderSummary | null,
): AgentData {
  return {
    loadMenu: async () => menu,
    loadRestaurantInfo: async () => restaurant,
    latestOrder: async () => latestOrder,
  };
}
