import { z } from "zod";
import { allergenSchema } from "../domain/menu.ts";

export function buildExtractionSchema(menuItemIds: string[]) {
  const itemSchema = z.object({
    menu_item_id: z.enum(menuItemIds),
    quantity: z.number().int().positive(),
    removed_ingredients: z.array(z.string()),
  });
  return z.discriminatedUnion("status", [
    z.object({
      status: z.literal("order"),
      items: z.array(itemSchema).min(1),
      allergies: z.array(allergenSchema),
      other_allergies: z.array(z.string()),
    }),
    z.object({
      status: z.literal("ambiguous"),
      candidates: z.array(z.enum(menuItemIds)).min(2),
    }),
    z.object({
      status: z.literal("not_in_menu"),
      absent_items: z.array(z.string()).min(1),
    }),
    z.object({
      status: z.literal("not_order"),
    }),
  ]);
}

export type Extraction = z.infer<ReturnType<typeof buildExtractionSchema>>;