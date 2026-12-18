import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { allergenSchema, type MenuItem } from "../domain/menu.ts";
import type { Decision } from "../domain/order.ts";

const itemSchema = z.object({
  menu_item_id: z.string().min(1),
  quantity: z.number().int().positive(),
  removed_ingredients: z.array(z.string()),
});

const decisionSchema = z.union([
  z.object({
    status: z.literal("order"),
    items: z.array(itemSchema).min(1),
    notes: z.array(
      z.object({
        type: z.enum(["ingredient_not_present", "ingredient_not_removable"]),
        menu_item_id: z.string().min(1),
        ingredient: z.string().min(1),
      }),
    ),
  }),
  z.object({
    status: z.literal("clarify"),
    reason: z.literal("ambiguous_item"),
    candidates: z.array(z.string()).min(1),
  }),
  z.object({
    status: z.literal("clarify"),
    reason: z.literal("allergen_conflict"),
    menu_item_id: z.string().min(1),
    allergens: z.array(allergenSchema).min(1),
    candidates: z.array(z.string()),
    kept_items: z.array(itemSchema),
  }),
  z.object({
    status: z.literal("clarify"),
    reason: z.literal("not_in_menu"),
    absent_items: z.array(z.string()).min(1),
  }),
  z.object({
    status: z.literal("clarify"),
    reason: z.literal("unknown_allergy"),
    allergies: z.array(z.string()).min(1),
  }),
  z.object({ status: z.literal("not_order") }),
  z.object({ status: z.literal("question") }),
  z.object({ status: z.literal("confirm"), has_question: z.boolean() }),
  z.object({ status: z.literal("cancel") }),
  z.object({
    status: z.literal("address"),
    address: z.string().min(1),
    district: z.string().min(1),
    has_question: z.boolean(),
  }),
]) satisfies z.ZodType<Decision>;

const fixtureSchema = z.object({
  id: z.string().min(1),
  tags: z.array(z.string()),
  history: z.array(z.object({ role: z.enum(["customer", "bot"]), text: z.string().min(1) })).default([]),
  message: z.string().min(1),
  customer: z.object({ allergies: z.array(allergenSchema) }),
  expected: decisionSchema,
  // for an order that also asks something: whether the model noticed the question. the decision of an order
  // does not carry it, so it is checked apart. left out, it is not checked
  has_question: z.boolean().optional(),
});

export type Fixture = z.infer<typeof fixtureSchema>;

// a typo in a fixture would quietly turn a right answer into a wrong one, so every file is checked on load
export function loadFixtures(dir: string, menu: MenuItem[]): Fixture[] {
  const menuIds = new Set(menu.map((item) => item.id));
  const files = readdirSync(dir)
    .filter((file) => file.endsWith(".json"))
    .sort();

  const fixtures = files.map((file) => {
    const parsed = fixtureSchema.safeParse(JSON.parse(readFileSync(join(dir, file), "utf8")));
    if (!parsed.success) {
      throw new Error(`${file}: ${z.prettifyError(parsed.error)}`);
    }
    for (const id of referencedIds(parsed.data.expected)) {
      if (!menuIds.has(id)) {
        throw new Error(`${file}: ${id} is not in the menu`);
      }
    }
    return parsed.data;
  });

  const ids = fixtures.map((fixture) => fixture.id);
  const duplicate = ids.find((id, index) => ids.indexOf(id) !== index);
  if (duplicate) {
    throw new Error(`fixture id ${duplicate} is used twice`);
  }
  return fixtures;
}

export function referencedIds(decision: Decision): string[] {
  if (decision.status === "order") {
    return [...decision.items, ...decision.notes].map((entry) => entry.menu_item_id);
  }
  if (decision.status !== "clarify") {
    return [];
  }
  switch (decision.reason) {
    case "ambiguous_item":
      return decision.candidates;
    case "allergen_conflict":
      return [decision.menu_item_id, ...decision.candidates, ...decision.kept_items.map((item) => item.menu_item_id)];
    case "not_in_menu":
    case "unknown_allergy":
      return [];
  }
}
