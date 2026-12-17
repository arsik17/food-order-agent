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
// nearest dishes through a lateral join, all in one statement
export async function searchMenu(db: pg.Pool, restaurantId: string, queries: VectorQuery[]): Promise<string[]> {
  const { rows } = await db.query<{ id: string }>(
    `select found.id
     from unnest($2::text[], $3::int[]) as query (vector, k)
     cross join lateral (
       select id
       from menu_items
       where restaurant_id = $1 and is_available and embedding is not null
       order by embedding <=> query.vector::extensions.vector
       limit query.k
     ) as found`,
    [restaurantId, queries.map((query) => JSON.stringify(query.vector)), queries.map((query) => query.k)],
  );
  return rows.map((row) => row.id);
}

export function createPgMenuIndex(db: pg.Pool): MenuIndex {
  return { search: (restaurantId, queries) => searchMenu(db, restaurantId, queries) };
}
