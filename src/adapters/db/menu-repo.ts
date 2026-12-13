import type pg from "pg";
import type { MenuItem } from "../../domain/menu.ts";

// rows are typed without zod: our own constraints in the schema already guarantee their shape
export async function loadMenu(db: pg.Pool, restaurantId: string): Promise<MenuItem[]> {
  const { rows } = await db.query<MenuItem>(
    `select id, name, category, price, ingredients, removable, allergens
     from menu_items
     where restaurant_id = $1 and is_available
     order by id`,
    [restaurantId],
  );
  return rows;
}
