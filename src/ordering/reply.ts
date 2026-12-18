import { allergenName, categoryName, type MenuItem } from "../domain/menu.ts";
import { type Decision, MAX_PORTIONS, type OrderNote, orderTotal, type RequestedItem } from "../domain/order.ts";
import type { Delivery, RestaurantInfo } from "../domain/restaurant.ts";

export const WELCOME_REPLY =
  "Здравствуйте! Я принимаю заказы и отвечаю на вопросы о меню и доставке. Напишите, что хотите заказать, например: «две маргариты и колу» или «плов без лука».";
export const TOO_LONG_REPLY = "Сообщение слишком длинное. Напишите, пожалуйста, заказ короче.";
export const FAILED_REPLY = "Не получилось разобрать сообщение. Напишите, пожалуйста, заказ еще раз.";
export const ERROR_REPLY = "Что-то пошло не так. Попробуйте, пожалуйста, еще раз чуть позже.";
export const NO_PENDING_ORDER_REPLY = "Сейчас нет заказа, который ждет подтверждения. Напишите, что хотите заказать.";
export const PAUSED_REPLY = "Сейчас бот не принимает заказы. Попробуйте, пожалуйста, позже.";
// people rarely mention an allergy by themselves, so the bot asks once a dialog, under the first order summary
export const ALLERGY_QUESTION = "Если у кого-то есть аллергия, напишите, я проверю блюда.";
export const QUESTION_FAILED_REPLY = "На вопрос сейчас не получилось ответить, спросите, пожалуйста, еще раз.";
export const TOO_MANY_TODAY_REPLY =
  "На сегодня лимит сообщений закончился. Напишите, пожалуйста, завтра или позвоните в ресторан.";
export const TOO_MANY_MESSAGES_REPLY =
  "Слишком много сообщений подряд. Подождите, пожалуйста, минуту и напишите снова.";

export const ADDRESS_REFUSED_REPLY =
  "Не могу принять такой адрес. Напишите, пожалуйста, только улицу, дом, квартиру и район, без ссылок и почты.";
export const ADDRESS_BEFORE_ORDER_REPLY =
  "Сначала напишите, что хотите заказать, а адрес я спрошу перед подтверждением.";

export function askAddressReply(info: Pick<RestaurantInfo, "delivery_zones">): string {
  return `Куда доставить? Напишите адрес и район. Мы доставляем в районы: ${districtList(info)}.`;
}

export function unknownDistrictReply(info: Pick<RestaurantInfo, "delivery_zones">): string {
  return `Не нашел в адресе район, куда мы доставляем. Наши районы: ${districtList(info)}. Напишите, пожалуйста, адрес вместе с районом.`;
}

function districtList(info: Pick<RestaurantInfo, "delivery_zones">): string {
  return info.delivery_zones.map((zone) => zone.district).join(", ");
}

export function closedReply(info: { opens_at: string; closes_at: string }): string {
  return `Сейчас ресторан закрыт, мы работаем с ${info.opens_at} до ${info.closes_at}. Напишите, пожалуйста, в это время, и я приму заказ.`;
}

const MAX_LISTED_CANDIDATES = 6;

export function tooManyPortionsReply(items: RequestedItem[], menu: MenuItem[], phone: string): string {
  const dishes = items
    .map(
      (item) => `«${menu.find((dish) => dish.id === item.menu_item_id)?.name ?? item.menu_item_id}» x${item.quantity}`,
    )
    .join(", ");
  return `Через бота можно заказать до ${MAX_PORTIONS} порций одного блюда, а у вас ${dishes}. Для большого заказа позвоните, пожалуйста, в ресторан: ${phone}.`;
}

// the current items are listed, so the next message can add to them instead of starting over
export function belowMinimumReply(items: RequestedItem[], menu: MenuItem[], minOrder: number): string {
  return [
    `Минимальная сумма заказа ${minOrder} тг, сейчас ${orderTotal(items, menu)} тг. Добавьте, пожалуйста, что-нибудь еще.`,
    "Сейчас в заказе:",
    ...orderLines(items, menu),
  ].join("\n");
}

function orderLines(items: RequestedItem[], menu: MenuItem[]): string[] {
  return items.map((requested) => {
    const dish = menu.find((entry) => entry.id === requested.menu_item_id);
    if (!dish) {
      throw new Error(`${requested.menu_item_id} is not on the menu`);
    }
    const without =
      requested.removed_ingredients.length > 0 ? ` (без: ${requested.removed_ingredients.join(", ")})` : "";
    return `${dish.name}${without} x${requested.quantity}, ${dish.price * requested.quantity} тг`;
  });
}

// what the new order changed in the one shown before, so a change the customer asked for is never silent.
// dishes are matched by id; a dish that appears twice in one order is not compared line by line
export function changeLines(before: RequestedItem[], after: RequestedItem[], menu: MenuItem[]): string[] {
  const name = (id: string) => menu.find((item) => item.id === id)?.name ?? id;
  const ids = [...new Set([...before, ...after].map((item) => item.menu_item_id))];
  return ids.flatMap((id) => {
    const old = before.filter((item) => item.menu_item_id === id);
    const now = after.filter((item) => item.menu_item_id === id);
    if (old.length > 1 || now.length > 1) {
      return [];
    }
    const [was] = old;
    const [is] = now;
    if (!was && is) {
      return [`Добавил «${name(id)}» x${is.quantity}.`];
    }
    if (was && !is) {
      return [`Убрал «${name(id)}».`];
    }
    if (!was || !is) {
      return [];
    }
    const lines: string[] = [];
    if (was.quantity !== is.quantity) {
      lines.push(`«${name(id)}»: теперь x${is.quantity} вместо x${was.quantity}.`);
    }
    const removed = is.removed_ingredients.filter((ingredient) => !was.removed_ingredients.includes(ingredient));
    const returned = was.removed_ingredients.filter((ingredient) => !is.removed_ingredients.includes(ingredient));
    if (removed.length > 0) {
      lines.push(`Убрал из «${name(id)}»: ${removed.join(", ")}.`);
    }
    if (returned.length > 0) {
      lines.push(`Вернул в «${name(id)}»: ${returned.join(", ")}.`);
    }
    return lines;
  });
}

export function orderSummary(items: RequestedItem[], menu: MenuItem[], delivery: Delivery | null): string[] {
  if (!delivery) {
    return ["Ваш заказ:", ...orderLines(items, menu), `Итого: ${orderTotal(items, menu)} тг`];
  }
  const fee = delivery.fee === 0 ? "бесплатно" : `${delivery.fee} тг`;
  return [
    "Ваш заказ:",
    ...orderLines(items, menu),
    `Доставка, ${delivery.district} район: ${fee}`,
    `Итого: ${orderTotal(items, menu) + delivery.fee} тг`,
    `Адрес: ${delivery.address}`,
  ];
}

export function unavailableReply(names: string[]): string {
  const dishes = names.map((name) => `«${name}»`).join(", ");
  return `К сожалению, сейчас нет в наличии: ${dishes}. Заказ не подтвержден, напишите, что взять вместо.`;
}

// delivery is the address of the pending order, null until the customer gives one
export function formatReply(decision: Decision, menu: MenuItem[], delivery: Delivery | null = null): string {
  const item = (id: string) => {
    const found = menu.find((menuItem) => menuItem.id === id);
    if (!found) {
      throw new Error(`menu item ${id} is not in the menu`);
    }
    return found;
  };

  if (decision.status === "question" || decision.status === "not_order") {
    throw new Error(`${decision.status} is answered by the agent, not by a fixed reply`);
  }
  if (decision.status === "address") {
    throw new Error("an address is answered with the order it goes to");
  }

  if (decision.status === "confirm") {
    return delivery
      ? `Спасибо, заказ подтвержден. Привезем примерно через ${delivery.minutes} минут.`
      : "Спасибо, заказ подтвержден.";
  }

  if (decision.status === "cancel") {
    return "Заказ отменен.";
  }

  if (decision.status === "order") {
    const notes = decision.notes.map((note) => noteText(note, item(note.menu_item_id).name));
    return [
      ...orderSummary(decision.items, menu, delivery),
      ...notes,
      "Все верно? Напишите «да», чтобы подтвердить.",
    ].join("\n");
  }

  switch (decision.reason) {
    case "ambiguous_item": {
      // "роллы" on a large menu matches about twenty dishes, and a list that long is not read
      if (decision.candidates.length > MAX_LISTED_CANDIDATES) {
        const names = decision.candidates.slice(0, MAX_LISTED_CANDIDATES - 1).map((id) => item(id).name);
        return `Уточните, пожалуйста, какое блюдо. Например: ${orList(names)}. Всего подходит ${decision.candidates.length}, напишите название или спросите, что есть.`;
      }
      const groups = Map.groupBy(decision.candidates.map(item), (candidate) => candidate.category);
      if (groups.size === 1) {
        return `Уточните, пожалуйста, какое блюдо: ${orList(decision.candidates.map((id) => item(id).name))}?`;
      }
      const lines = [...groups].map(
        ([category, items]) => `${categoryName(category)}: ${orList(items.map((candidate) => candidate.name))}`,
      );
      return ["Уточните, пожалуйста, что именно:", ...lines].join("\n");
    }
    case "allergen_conflict": {
      const name = item(decision.menu_item_id).name;
      const conflict = `В блюде «${name}» есть ${andList(decision.allergens.map((allergen) => allergenName(allergen)))}`;
      const question =
        decision.candidates.length === 0
          ? `${conflict}, и похожей замены в меню нет. Убрать «${name}» из заказа? Или напишите, что взять вместо него.`
          : `${conflict}. Убрать «${name}» из заказа? Или напишите, на что заменить, например: ${orList(decision.candidates.map((id) => item(id).name))}.`;
      if (decision.kept_items.length === 0) {
        return question;
      }
      const kept = decision.kept_items
        .map((keptItem) => {
          const without =
            keptItem.removed_ingredients.length > 0 ? ` (без: ${keptItem.removed_ingredients.join(", ")})` : "";
          return `${item(keptItem.menu_item_id).name}${without} x${keptItem.quantity}`;
        })
        .join(", ");
      return `${question}\nОстальное оставляю в заказе: ${kept}.`;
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
  return joinLast(names, "или");
}

function andList(names: string[]): string {
  return joinLast(names, "и");
}

function joinLast(names: string[], word: string): string {
  if (names.length <= 1) {
    return names.join("");
  }
  return `${names.slice(0, -1).join(", ")} ${word} ${names.at(-1)}`;
}
