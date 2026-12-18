import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { cleanText, isAcceptableAddress } from "./clean-text.ts";

describe("cleanText", () => {
  test("joins a letter written in two parts and keeps the number sign", () => {
    assert.equal(cleanText("улица Наурызбаи\u0306, дом №5"), "улица Наурызбай, дом №5");
  });

  test("removes zero width and direction marks", () => {
    assert.equal(cleanText("Абая\u200b 10\u202e кв 5"), "Абая 10 кв 5");
  });

  test("turns a tab into a space instead of gluing the words", () => {
    assert.equal(cleanText("два\tплова"), "два плова");
  });

  test("keeps line breaks, but not long runs of them", () => {
    assert.equal(cleanText(" плов \r\n\r\n\r\n колу "), "плов\n\nколу");
  });

  test("keeps kazakh letters and mixed latin", () => {
    assert.equal(cleanText("Abai 10, Әл-Фараби  қ."), "Abai 10, Әл-Фараби қ.");
  });
});

describe("isAcceptableAddress", () => {
  test("takes an ordinary address", () => {
    assert.equal(isAcceptableAddress("ул. Абая 10, кв 5, подъезд 2"), true);
    assert.equal(isAcceptableAddress("мкр Самал-2, д.58"), true);
  });

  test("refuses a link, a domain or an email", () => {
    assert.equal(isAcceptableAddress("Абая 10, оплата https://pay.example"), false);
    assert.equal(isAcceptableAddress("Абая 10, оплата на kaspi-pay.kz"), false);
    assert.equal(isAcceptableAddress("Абая 10, пишите a@b.kz"), false);
  });

  test("refuses an address that is too long instead of cutting it", () => {
    assert.equal(isAcceptableAddress("Абая 10 ".repeat(40)), false);
  });
});
