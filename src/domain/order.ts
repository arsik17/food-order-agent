import type { Allergen, MenuItem } from "./menu.ts";

export type RequestedItem = {
  menu_item_id: string;
  quantity: number;
  removed_ingredients: string[];
};

type OrderExtras = {
  allergies: Allergen[];
  other_allergies: string[];
  // the message also asks something, like "плов, и через сколько привезете?". the question is answered after the order part
  has_question: boolean;
};

// what the customer asked for, as understood from the message
export type CustomerRequest =
  | ({ status: "order"; items: RequestedItem[] } & OrderExtras)
  | ({ status: "ambiguous"; candidates: string[] } & OrderExtras)
  | ({ status: "not_in_menu"; absent_items: string[] } & OrderExtras)
  | { status: "not_order" }
  | { status: "question" }
  // has_question: the "yes" comes with a question, like "да, а сколько ждать?", which is answered after confirming
  | { status: "confirm"; has_question: boolean }
  // a delivery address. district is one of the restaurant's zones, or anything else when the customer named none
  | { status: "address"; address: string; district: string; has_question: boolean }
  | { status: "cancel" };

export type OrderNote = {
  type: "ingredient_not_present" | "ingredient_not_removable";
  menu_item_id: string;
  ingredient: string;
};

export type Decision =
  | { status: "order"; items: RequestedItem[]; notes: OrderNote[] }
  | { status: "clarify"; reason: "ambiguous_item"; candidates: string[] }
  | {
      status: "clarify";
      reason: "allergen_conflict";
      menu_item_id: string;
      allergens: Allergen[];
      candidates: string[];
      // the rest of the order that is safe and stays, so the customer sees nothing else was lost
      kept_items: RequestedItem[];
    }
  | { status: "clarify"; reason: "not_in_menu"; absent_items: string[] }
  | { status: "clarify"; reason: "unknown_allergy"; allergies: string[] }
  | { status: "not_order" }
  | { status: "question" }
  | { status: "confirm"; has_question: boolean }
  | { status: "address"; address: string; district: string; has_question: boolean }
  | { status: "cancel" };

export function decideOrder(request: CustomerRequest, menu: MenuItem[], customerAllergies: Allergen[]): Decision {
  // these carry no items: the service handles them against the pending order or hands them to the agent
  if (request.status === "confirm") {
    return { status: "confirm", has_question: request.has_question };
  }
  if (request.status === "address") {
    return request;
  }
  if (request.status === "not_order" || request.status === "question" || request.status === "cancel") {
    return { status: request.status };
  }

  // we cannot check an allergy we have no code for, so we ask before anything else
  if (request.other_allergies.length > 0) {
    return { status: "clarify", reason: "unknown_allergy", allergies: request.other_allergies };
  }

  if (request.status === "not_in_menu") {
    return { status: "clarify", reason: "not_in_menu", absent_items: request.absent_items };
  }

  const allergies = new Set([...customerAllergies, ...request.allergies]);
  const menuById = new Map(menu.map((item) => [item.id, item]));

  if (request.status === "ambiguous") {
    const candidates = request.candidates.map((id) => findItem(menuById, id));
    const safe = candidates.filter((item) => isSafe(item, allergies));
    const [first] = candidates;
    if (safe.length > 0 || !first) {
      return { status: "clarify", reason: "ambiguous_item", candidates: safe.map((item) => item.id) };
    }
    return allergenConflict(first, menu, allergies, []);
  }

  const requested = request.items.map((item) => findItem(menuById, item.menu_item_id));
  const unsafe = requested.find((item) => !isSafe(item, allergies));
  if (unsafe) {
    const kept = request.items.filter((item) => isSafe(findItem(menuById, item.menu_item_id), allergies));
    return allergenConflict(unsafe, menu, allergies, kept);
  }

  const notes: OrderNote[] = [];
  const items = request.items.map((requestedItem) => {
    const menuItem = findItem(menuById, requestedItem.menu_item_id);
    const removed: string[] = [];
    for (const ingredient of requestedItem.removed_ingredients) {
      if (!menuItem.ingredients.includes(ingredient)) {
        notes.push({ type: "ingredient_not_present", menu_item_id: menuItem.id, ingredient });
      } else if (!menuItem.removable.includes(ingredient)) {
        notes.push({ type: "ingredient_not_removable", menu_item_id: menuItem.id, ingredient });
      } else {
        removed.push(ingredient);
      }
    }
    return { ...requestedItem, removed_ingredients: removed };
  });

  return { status: "order", items, notes };
}

function isSafe(item: MenuItem, allergies: Set<Allergen>): boolean {
  return !item.allergens.some((allergen) => allergies.has(allergen));
}

function findItem(menuById: Map<string, MenuItem>, id: string): MenuItem {
  const item = menuById.get(id);
  if (!item) {
    throw new Error(`menu item ${id} is not in the menu`);
  }
  return item;
}

// a large menu has dozens of safe dishes in one category, and a customer reads a few
const MAX_SUBSTITUTES = 3;

// offers the safe items of the same category that share the most ingredients with the one we refuse.
// when none share any, like drinks, the closest in price come first, so a cheap drink is not swapped for a dear one
function allergenConflict(item: MenuItem, menu: MenuItem[], allergies: Set<Allergen>, kept: RequestedItem[]): Decision {
  const options = menu.filter(
    (other) => other.id !== item.id && other.category === item.category && isSafe(other, allergies),
  );
  const shared = (other: MenuItem) =>
    other.ingredients.filter((ingredient) => item.ingredients.includes(ingredient)).length;
  const best = Math.max(0, ...options.map(shared));
  const candidates = (best > 0 ? options.filter((other) => shared(other) === best) : options)
    .toSorted((a, b) => Math.abs(a.price - item.price) - Math.abs(b.price - item.price))
    .slice(0, MAX_SUBSTITUTES);

  return {
    status: "clarify",
    reason: "allergen_conflict",
    menu_item_id: item.id,
    allergens: item.allergens.filter((allergen) => allergies.has(allergen)),
    candidates: candidates.map((other) => other.id),
    kept_items: kept,
  };
}

// in tenge, by the menu prices of right now. the order keeps its own copy of the prices once it is saved
// more of one dish than this is a catering order: the kitchen has to agree to it on the phone
export const MAX_PORTIONS = 50;

export function tooManyPortions(items: RequestedItem[]): RequestedItem[] {
  return items.filter((item) => item.quantity > MAX_PORTIONS);
}

export function orderTotal(items: RequestedItem[], menu: MenuItem[]): number {
  return items.reduce((sum, requested) => {
    const dish = menu.find((item) => item.id === requested.menu_item_id);
    if (!dish) {
      throw new Error(`${requested.menu_item_id} is not on the menu`);
    }
    return sum + dish.price * requested.quantity;
  }, 0);
}
