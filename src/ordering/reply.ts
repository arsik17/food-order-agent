import type { MenuItem } from "../domain/menu.ts";
import type { Decision, OrderNote } from "../domain/order.ts";

export const FAILED_REPLY = "Не получилось разобрать сообщение. Напишите, пожалуйста, заказ еще раз.";
export const NO_PENDING_ORDER_REPLY = "Сейчас нет заказа, который ждет подтверждения. Напишите, что хотите заказать.";

export function formatReply(decision: Decision, menu: MenuItem[]): string {
  const item = (id: string) => {
    const found = menu.find((menuItem) => menuItem.id === id);
    if (!found) {
      throw new Error(`menu item ${id} is not in the menu`);
    }
    return found;
  };

  if (decision.status === "not_order") {
    return "Я принимаю заказы еды. Напишите, что хотите заказать.";
  }

  if (decision.status === "confirm") {
    return "Спасибо, заказ подтвержден.";
  }

  if (decision.status === "cancel") {
    return "Заказ отменен.";
  }

  if (decision.status === "order") {
    const lines = decision.items.map((requested) => {
      const { name, price } = item(requested.menu_item_id);
      const without = requested.removed_ingredients.length > 0 ? ` (без: ${requested.removed_ingredients.join(", ")})` : "";
      return `${name}${without} x${requested.quantity}, ${price * requested.quantity} тг`;
    });
    const total = decision.items.reduce((sum, requested) => sum + item(requested.menu_item_id).price * requested.quantity, 0);
    const notes = decision.notes.map((note) => noteText(note, item(note.menu_item_id).name));
    return ["Ваш заказ:", ...lines, `Итого: ${total} тг`, ...notes, "Все верно? Напишите «да», чтобы подтвердить."].join("\n");
  }

  switch (decision.reason) {
    case "ambiguous_item":
      return `Уточните, пожалуйста, какое блюдо: ${orList(decision.candidates.map((id) => item(id).name))}?`;
    case "allergen_conflict": {
      const name = item(decision.menu_item_id).name;
      if (decision.candidates.length === 0) {
        return `В блюде «${name}» есть аллерген из вашего списка, и похожей замены в меню нет.`;
      }
      return `В блюде «${name}» есть аллерген из вашего списка. Могу предложить: ${orList(decision.candidates.map((id) => item(id).name))}.`;
    }
    case "not_in_menu":
      return `К сожалению, этого нет в меню: ${decision.absent_items.join(", ")}.`;
    case "unknown_allergy":
      return `Мы не можем проверить блюда на аллергию: ${decision.allergies.join(", ")}. Напишите, пожалуйста, какие продукты исключить.`;
  }
}

function noteText(note: OrderNote, itemName: string): string {
  if (note.type === "ingredient_not_present") {
    return `В блюде «${itemName}» нет ингредиента «${note.ingredient}», убирать ничего не нужно.`;
  }
  return `Из блюда «${itemName}» нельзя убрать «${note.ingredient}».`;
}

function orList(names: string[]): string {
  if (names.length <= 1) {
    return names.join("");
  }
  return `${names.slice(0, -1).join(", ")} или ${names.at(-1)}`;
}
