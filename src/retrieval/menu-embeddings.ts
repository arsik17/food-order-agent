import { readFileSync } from "node:fs";
import { z } from "zod";
import { allergenName, categoryName, type MenuItem } from "../domain/menu.ts";
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL } from "../llm/embeddings.ts";

// what gets embedded for a dish: its name, kind, ingredients and allergens, the words a customer would use.
// the allergens are there for "блюдо с орехами": "соус песто" alone does not tell the model there are nuts
export function dishText(item: MenuItem): string {
  const allergens = item.allergens.length > 0 ? ` Аллергены: ${item.allergens.map(allergenName).join(", ")}.` : "";
  return `${item.name}. ${categoryName(item.category)}. ${item.ingredients.join(", ")}.${allergens}`;
}

const menuEmbeddingsSchema = z.object({
  model: z.literal(EMBEDDING_MODEL),
  dimensions: z.literal(EMBEDDING_DIMENSIONS),
  vectors: z.record(z.string(), z.array(z.number()).length(EMBEDDING_DIMENSIONS)),
});

export type MenuEmbeddings = z.infer<typeof menuEmbeddingsSchema>;

// a file made with another model or size would compare vectors that mean nothing to each other
export function loadMenuEmbeddings(path: string, menu: MenuItem[]): MenuEmbeddings {
  const embeddings = menuEmbeddingsSchema.parse(JSON.parse(readFileSync(path, "utf8")));
  const missing = menu.filter((item) => !embeddings.vectors[item.id]).map((item) => item.id);
  if (missing.length > 0) {
    throw new Error(`${path} has no vectors for ${missing.join(", ")}, run npm run menu:embed`);
  }
  return embeddings;
}

export function embeddingsPath(menuPath: string): string {
  return menuPath.replace(/\.json$/, ".embeddings.json");
}
