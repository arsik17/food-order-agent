import type pg from "pg";
import type { MenuItem } from "../../domain/menu.ts";
import type { MenuIndex } from "../../retrieval/menu-search.ts";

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

// <=> is the cosine distance from pgvector: the smaller, the closer
export async function searchMenu(db: pg.Pool, restaurantId: string, vector: number[], k: number): Promise<string[]> {
  const { rows } = await db.query<{ id: string }>(
    `select id
     from menu_items
     where restaurant_id = $1 and is_available and embedding is not null
     order by embedding <=> $2::extensions.vector
     limit $3`,
    [restaurantId, JSON.stringify(vector), k],
  );
  return rows.map((row) => row.id);
}

export function createPgMenuIndex(db: pg.Pool): MenuIndex {
  return { search: (restaurantId, vector, k) => searchMenu(db, restaurantId, vector, k) };
}
