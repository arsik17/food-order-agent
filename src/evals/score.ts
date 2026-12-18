import type { Decision, OrderNote, RequestedItem } from "../domain/order.ts";

export type Verdict =
  | "ok"
  | "wrong_status"
  | "wrong_items"
  | "wrong_quantity"
  | "wrong_modifiers"
  | "wrong_candidates"
  | "wrong_allergens"
  | "wrong_absent_items"
  | "wrong_district"
  | "wrong_address"
  | "missed_question";

export function score(actual: Decision, expected: Decision): Verdict {
  if (expected.status !== actual.status) return "wrong_status";

  if (actual.status === "confirm") {
    if (expected.status !== "confirm") return "wrong_status";
    return actual.has_question === expected.has_question ? "ok" : "missed_question";
  }

  if (actual.status === "cancel" || actual.status === "not_order" || actual.status === "question") return "ok";

  // the district picks the price and time, so it must match exactly. the address is free text,
  // so only its numbers are compared: a missed house or flat number sends the courier to the wrong door
  if (actual.status === "address") {
    if (expected.status !== "address") return "wrong_status";
    if (expected.district !== actual.district) return "wrong_district";
    if (!sameLists(numbers(expected.address), numbers(actual.address))) return "wrong_address";
    return actual.has_question === expected.has_question ? "ok" : "missed_question";
  }

  // each check adds one field to the previous one, so the first check that fails names what went wrong
  if (actual.status === "order") {
    if (expected.status !== "order") return "wrong_status";
    if (!sameLists(expected.items.map(dish), actual.items.map(dish))) return "wrong_items";
    if (!sameLists(expected.items.map(dishWithQuantity), actual.items.map(dishWithQuantity))) return "wrong_quantity";
    if (!sameLists(expected.items.map(fullLine), actual.items.map(fullLine))) return "wrong_modifiers";
    if (!sameLists(expected.notes.map(note), actual.notes.map(note))) return "wrong_modifiers";
    return "ok";
  }

  if (expected.status !== "clarify" || expected.reason !== actual.reason) return "wrong_status";

  switch (actual.reason) {
    case "ambiguous_item":
      if (expected.reason !== "ambiguous_item") return "wrong_status";
      return sameLists(expected.candidates, actual.candidates) ? "ok" : "wrong_candidates";
    case "allergen_conflict":
      if (expected.reason !== "allergen_conflict") return "wrong_status";
      if (expected.menu_item_id !== actual.menu_item_id) return "wrong_items";
      if (!sameLists(expected.allergens, actual.allergens)) return "wrong_allergens";
      // a dish missing from what stays would quietly drop out of the order
      if (!sameLists(expected.kept_items.map(dishWithQuantity), actual.kept_items.map(dishWithQuantity)))
        return "wrong_items";
      return sameLists(expected.candidates, actual.candidates) ? "ok" : "wrong_candidates";
    // free text from the customer, so only the count is compared: "шаурму" and "шаурма" are the same answer
    case "not_in_menu":
      if (expected.reason !== "not_in_menu") return "wrong_status";
      return expected.absent_items.length === actual.absent_items.length ? "ok" : "wrong_absent_items";
    case "unknown_allergy":
      if (expected.reason !== "unknown_allergy") return "wrong_status";
      return expected.allergies.length === actual.allergies.length ? "ok" : "wrong_allergens";
  }
}

function numbers(text: string): string[] {
  return text.match(/\d+/g) ?? [];
}

function dish(item: RequestedItem): string {
  return item.menu_item_id;
}

function dishWithQuantity(item: RequestedItem): string {
  return `${item.menu_item_id}:${item.quantity}`;
}

function fullLine(item: RequestedItem): string {
  return `${item.menu_item_id}:${item.quantity}:${item.removed_ingredients.toSorted().join("+")}`;
}

function note(entry: OrderNote): string {
  return `${entry.type}:${entry.menu_item_id}:${entry.ingredient}`;
}

function sameLists(expected: string[], actual: string[]): boolean {
  return expected.toSorted().join(",") === actual.toSorted().join(",");
}
