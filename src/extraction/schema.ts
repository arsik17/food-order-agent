import { z } from "zod";
import { allergenSchema } from "../domain/menu.ts";
import type { CustomerRequest } from "../domain/order.ts";

// a district the customer did not name or that has no zone. the code then asks again with the list of zones
export const UNKNOWN_DISTRICT = "unknown";

export function buildExtractionSchema(menuItemIds: string[], districts: string[]) {
  const itemSchema = z.object({
    menu_item_id: z.enum(menuItemIds),
    // no upper limit here: a cap in the schema would make the model quietly return a smaller order.
    // any number reaches the code, which explains the limit to the customer
    quantity: z.number().int().positive(),
    removed_ingredients: z.array(z.string()),
  });
  // an allergy mentioned in the message must survive whatever the status is
  const allergyFields = {
    allergies: z.array(allergenSchema),
    other_allergies: z.array(z.string()),
    has_question: z.boolean(),
  };
  return z.discriminatedUnion("status", [
    z.object({
      status: z.literal("order"),
      items: z.array(itemSchema).min(1),
      ...allergyFields,
    }),
    z.object({
      status: z.literal("ambiguous"),
      candidates: z.array(z.enum(menuItemIds)).min(2),
      ...allergyFields,
    }),
    z.object({
      status: z.literal("not_in_menu"),
      absent_items: z.array(z.string()).min(1),
      ...allergyFields,
    }),
    z.object({
      status: z.literal("not_order"),
    }),
    z.object({
      status: z.literal("question"),
    }),
    z.object({
      status: z.literal("confirm"),
      has_question: z.boolean(),
    }),
    z.object({
      status: z.literal("address"),
      address: z.string().min(1),
      district: z.enum([...districts, UNKNOWN_DISTRICT]),
      has_question: z.boolean(),
    }),
    z.object({
      status: z.literal("cancel"),
    }),
  ]) satisfies z.ZodType<CustomerRequest>;
}

export type Extraction = z.infer<ReturnType<typeof buildExtractionSchema>>;
