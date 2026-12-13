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
