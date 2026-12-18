import { readFileSync } from "node:fs";
import { createDbPool } from "../src/adapters/db/pool.ts";
import { config } from "../src/config.ts";
import { menuSchema } from "../src/domain/menu.ts";
import { log } from "../src/logger.ts";
import { embeddingsPath, loadMenuEmbeddings } from "../src/retrieval/menu-embeddings.ts";

// writes the dish vectors from the files into the database the env points at, local or deployed.
// the seed sets them only once, so after npm run menu:embed this is how a running database gets them
const MENUS = ["data/menu.json", "data/menu.large.json"];

const db = createDbPool(config.DATABASE_URL);
const client = await db.connect();
try {
  // all dishes or none: a half updated menu would compare vectors of two different texts
  await client.query("begin");
  for (const path of MENUS) {
    const menu = menuSchema.parse(JSON.parse(readFileSync(path, "utf8")));
    const embeddings = loadMenuEmbeddings(embeddingsPath(path), menu.items);
    let updated = 0;
    for (const item of menu.items) {
      const result = await client.query(
        `update menu_items set embedding = $3::extensions.vector, embedding_model = $4
         where id = $1 and restaurant_id = $2`,
        [item.id, menu.restaurant, JSON.stringify(embeddings.vectors[item.id]), embeddings.model],
      );
      updated += result.rowCount ?? 0;
    }
    log.info("dish vectors updated", { restaurantId: menu.restaurant, dishes: updated, model: embeddings.model });
  }
  await client.query("commit");
} catch (error) {
  await client.query("rollback");
  throw error;
} finally {
  client.release();
  await db.end();
}
