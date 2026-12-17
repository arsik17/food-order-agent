import type pg from "pg";
import type { MenuItem } from "../../domain/menu.ts";
import type { MenuIndex, VectorQuery } from "../../retrieval/menu-search.ts";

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

// <=> is the cosine distance from pgvector: the smaller, the closer. every query vector gets its own
// nearest dishes through a lateral join, all in one statement.
// a dish added after the last npm run menu:embed, or embedded with another model, cannot be found by its vector,
// so it is always shown to the model instead of being silently missing from the menu
export async function searchMenu(
  db: pg.Pool,
  restaurantId: string,
  model: string,
  queries: VectorQuery[],
): Promise<string[]> {
  const { rows } = await db.query<{ id: string }>(
    `select found.id
     from unnest($3::text[], $4::int[]) as query (vector, k)
     cross join lateral (
       select id
       from menu_items
       where restaurant_id = $1 and is_available and embedding_model = $2
       order by embedding <=> query.vector::extensions.vector
       limit query.k
     ) as found
     union
     select id
     from menu_items
     where restaurant_id = $1 and is_available and embedding_model is distinct from $2`,
    [restaurantId, model, queries.map((query) => JSON.stringify(query.vector)), queries.map((query) => query.k)],
  );
  return rows.map((row) => row.id);
}

export function createPgMenuIndex(db: pg.Pool, model: string): MenuIndex {
  return { search: (restaurantId, queries) => searchMenu(db, restaurantId, model, queries) };
}
