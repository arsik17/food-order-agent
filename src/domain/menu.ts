import { z } from "zod";

export const ALLERGENS = ["gluten", "milk", "eggs", "nuts", "fish", "sesame"] as const;

export const allergenSchema = z.enum(ALLERGENS);

export const menuItemSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.string().min(1),
  price: z.number().int().positive(),
  ingredients: z.array(z.string()),
  removable: z.array(z.string()),
  allergens: z.array(allergenSchema),
});

export const menuSchema = z.object({
  restaurant: z.string().min(1),
  currency: z.literal("KZT"),
  items: z.array(menuItemSchema).min(1),
});

export type Allergen = z.infer<typeof allergenSchema>;
export type MenuItem = z.infer<typeof menuItemSchema>;
export type Menu = z.infer<typeof menuSchema>;

// categories come from the menu data, so an unknown one falls back to its id
const CATEGORY_NAMES: Record<string, string> = {
  pizza: "пицца",
  rolls: "роллы",
  burgers: "бургеры",
  hot: "горячее",
  salads: "салаты",
  sides: "гарниры",
  drinks: "напитки",
  sushi: "суши и сеты",
  shawarma: "шаурма",
  soups: "супы",
  desserts: "десерты",
  breakfast: "завтраки",
};

export function categoryName(category: string): string {
  return CATEGORY_NAMES[category] ?? category;
}

const ALLERGEN_NAMES: Record<Allergen, string> = {
  gluten: "глютен",
  milk: "молоко",
  eggs: "яйца",
  nuts: "орехи",
  fish: "рыба",
  sesame: "кунжут",
};

export function allergenName(allergen: Allergen): string {
  return ALLERGEN_NAMES[allergen];
}
