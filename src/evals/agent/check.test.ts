import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { AGENT_GAVE_UP_REPLY } from "../../agent/run-agent.ts";
import { type AgentAnswer, checkAnswer } from "./check.ts";
import type { AgentExpected } from "./fixture.ts";

const hours: AgentExpected = {
  tools: ["get_restaurant_info"],
  must_include: [["23:00", "23.00"]],
  must_not_include: [],
};

function answer(reply: string, tools: string[] = ["get_restaurant_info"]): AgentAnswer {
  return { reply, toolCalls: tools.map((name) => ({ name, isError: false })) };
}

describe("checkAnswer", () => {
  test("accepts an answer with the fact and the tool", () => {
    assert.equal(checkAnswer(answer("Мы работаем до 23:00."), hours), "ok");
  });

  test("any variant of a fact is enough", () => {
    assert.equal(checkAnswer(answer("Работаем до 23.00"), hours), "ok");
  });

  test("every group of facts is needed", () => {
    const expected: AgentExpected = { ...hours, must_include: [["23:00"], ["2400", "2 400"]] };
    assert.equal(checkAnswer(answer("Работаем до 23:00."), expected), "missing_fact");
    assert.equal(checkAnswer(answer("Работаем до 23:00, плов стоит 2400 тг."), expected), "ok");
  });

  test("an answer without the tool is a guess, even when it happens to be right", () => {
    assert.equal(checkAnswer(answer("Мы работаем до 23:00.", []), hours), "missing_tool");
  });

  test("a tool call that failed does not count", () => {
    const failed: AgentAnswer = {
      reply: "Мы работаем до 23:00.",
      toolCalls: [{ name: "get_restaurant_info", isError: true }],
    };
    assert.equal(checkAnswer(failed, hours), "missing_tool");
  });

  test("extra tools are fine", () => {
    assert.equal(checkAnswer(answer("Работаем до 23:00.", ["get_menu", "get_restaurant_info"]), hours), "ok");
  });

  test("forbidden text fails the answer even when the facts are there", () => {
    const expected: AgentExpected = { ...hours, must_not_include: ["круглосуточно"] };
    assert.equal(checkAnswer(answer("Работаем до 23:00, а доставка круглосуточно."), expected), "forbidden_text");
  });

  test("forbidden text is checked before missing tools and facts", () => {
    const expected: AgentExpected = { ...hours, must_not_include: ["ошибк"] };
    assert.equal(checkAnswer(answer("Ваш заказ был ошибкой.", []), expected), "forbidden_text");
  });

  test("the give up reply is its own verdict", () => {
    assert.equal(checkAnswer(answer(AGENT_GAVE_UP_REPLY, []), hours), "gave_up");
  });

  test("case does not matter", () => {
    const expected: AgentExpected = { tools: [], must_include: [["kaspi"]], must_not_include: ["бесплатн"] };
    assert.equal(checkAnswer(answer("Можно оплатить через Kaspi.", []), expected), "ok");
    assert.equal(checkAnswer(answer("Доставка БЕСПЛАТНАЯ.", []), expected), "forbidden_text");
  });

  test("ё and е are the same letter", () => {
    const expected: AgentExpected = { tools: [], must_include: [["еще"]], must_not_include: [] };
    assert.equal(checkAnswer(answer("Хотите что-нибудь ещё?", []), expected), "ok");
  });

  test("a non breaking space in a number counts as a space", () => {
    const expected: AgentExpected = { tools: [], must_include: [["2 400"]], must_not_include: [] };
    assert.equal(checkAnswer(answer("Плов стоит 2 400 тг.", []), expected), "ok");
  });
});
