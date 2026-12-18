import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, test } from "node:test";
import { menuSchema } from "../domain/menu.ts";
import { changeLines, formatReply } from "./reply.ts";

const menu = menuSchema.parse(JSON.parse(readFileSync("data/menu.json", "utf8"))).items;

describe("formatReply", () => {
  test("names a few dishes and how many match when a request matches many", () => {
    const candidates = menu.filter((item) => item.category !== "drinks").map((item) => item.id);
    const reply = formatReply({ status: "clarify", reason: "ambiguous_item", candidates }, menu);
    const names = candidates.slice(0, 5).map((id) => menu.find((item) => item.id === id)?.name);
    assert.ok(candidates.length > 6);
    assert.ok(reply.startsWith("Уточните, пожалуйста, какое блюдо. Например: "), reply);
    assert.ok(
      names.every((name) => name && reply.includes(name)),
      reply,
    );
    assert.ok(reply.includes(`Всего подходит ${candidates.length}`), reply);
  });

  test("lists order lines with total and notes", () => {
    const reply = formatReply(
      {
        status: "order",
        items: [
          { menu_item_id: "pizza_margherita", quantity: 2, removed_ingredients: [] },
          { menu_item_id: "burger_classic", quantity: 1, removed_ingredients: ["лук"] },
        ],
        notes: [{ type: "ingredient_not_removable", menu_item_id: "plov", ingredient: "морковь" }],
      },
      menu,
    );
    assert.equal(
      reply,
      [
        "Ваш заказ:",
        "Маргарита x2, 5800 тг",
        "Классический бургер (без: лук) x1, 2800 тг",
        "Итого: 8600 тг",
        "Из блюда «Плов» нельзя убрать «морковь».",
        "Все верно? Напишите «да», чтобы подтвердить.",
      ].join("\n"),
    );
  });

  test("asks which dish when the request is ambiguous", () => {
    const reply = formatReply(
      { status: "clarify", reason: "ambiguous_item", candidates: ["pizza_chicken_bbq", "pizza_pesto_chicken"] },
      menu,
    );
    assert.equal(reply, "Уточните, пожалуйста, какое блюдо: Барбекю с курицей или Песто с курицей?");
  });

  test("groups an ambiguous answer by kind of dish", () => {
    const reply = formatReply(
      {
        status: "clarify",
        reason: "ambiguous_item",
        candidates: ["roll_california", "roll_philadelphia", "pizza_chicken_bbq", "pizza_pesto_chicken"],
      },
      menu,
    );
    assert.equal(
      reply,
      [
        "Уточните, пожалуйста, что именно:",
        "роллы: Калифорния или Филадельфия",
        "пицца: Барбекю с курицей или Песто с курицей",
      ].join("\n"),
    );
  });

  test("says which dishes stay in the order", () => {
    const reply = formatReply(
      {
        status: "clarify",
        reason: "allergen_conflict",
        menu_item_id: "drink_ayran",
        allergens: ["milk"],
        candidates: ["drink_cola"],
        kept_items: [{ menu_item_id: "plov", quantity: 2, removed_ingredients: ["нут"] }],
      },
      menu,
    );
    assert.equal(
      reply,
      "В блюде «Айран 0.5» есть молоко. Убрать «Айран 0.5» из заказа? Или напишите, на что заменить, например: Coca-Cola 0.5.\nОстальное оставляю в заказе: Плов (без: нут) x2.",
    );
  });

  test("names the allergen and says when there is no replacement", () => {
    const reply = formatReply(
      {
        status: "clarify",
        reason: "allergen_conflict",
        menu_item_id: "salad_caesar",
        allergens: ["fish"],
        candidates: [],
        kept_items: [],
      },
      menu,
    );
    assert.equal(
      reply,
      "В блюде «Цезарь с курицей» есть рыба, и похожей замены в меню нет. Убрать «Цезарь с курицей» из заказа? Или напишите, что взять вместо него.",
    );
  });

  test("throws on an id that is not in the menu", () => {
    assert.throws(() =>
      formatReply({ status: "clarify", reason: "ambiguous_item", candidates: ["nope", "plov"] }, menu),
    );
  });
});

describe("changeLines", () => {
  const item = (id: string, quantity = 1, removed: string[] = []) => ({
    menu_item_id: id,
    quantity,
    removed_ingredients: removed,
  });

  test("names a removed ingredient, so the change is not silent", () => {
    assert.deepEqual(
      changeLines(
        [item("pizza_chicken_bbq"), item("drink_cola")],
        [item("pizza_chicken_bbq", 1, ["красный лук"]), item("drink_cola")],
        menu,
      ),
      ["Убрал из «Барбекю с курицей»: красный лук."],
    );
  });

  test("names added and removed dishes and a new quantity", () => {
    assert.deepEqual(changeLines([item("plov"), item("drink_cola")], [item("plov", 2), item("salad_caesar")], menu), [
      "«Плов»: теперь x2 вместо x1.",
      "Убрал «Coca-Cola 0.5».",
      "Добавил «Цезарь с курицей» x1.",
    ]);
  });

  test("says nothing when the order is the same", () => {
    assert.deepEqual(changeLines([item("plov")], [item("plov")], menu), []);
  });
});
