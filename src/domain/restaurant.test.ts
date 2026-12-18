import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { deliveryTo, isOpen } from "./restaurant.ts";

const almaty = { timezone: "Asia/Almaty", opens_at: "10:00", closes_at: "23:00" };
// Almaty is UTC+5, so 14:00 there is 09:00 UTC
const at = (utc: string) => new Date(`2026-12-17T${utc}:00Z`);

describe("isOpen", () => {
  test("is open in the middle of the day", () => {
    assert.equal(isOpen(almaty, at("09:00")), true);
  });

  test("is closed at night, as in the live chat at 00:44", () => {
    assert.equal(isOpen(almaty, at("19:44")), false);
  });

  test("opens at the opening minute and closes at the closing one", () => {
    assert.equal(isOpen(almaty, at("05:00")), true);
    assert.equal(isOpen(almaty, at("04:59")), false);
    assert.equal(isOpen(almaty, at("18:00")), false);
  });

  test("uses the restaurant's timezone, not the server's", () => {
    // 09:30 UTC is still morning for a server in London, but 14:30 in Almaty
    assert.equal(isOpen(almaty, at("09:30")), true);
    assert.equal(isOpen({ ...almaty, timezone: "Europe/London" }, at("09:30")), false);
  });

  test("handles hours past midnight", () => {
    const bar = { timezone: "Asia/Almaty", opens_at: "18:00", closes_at: "02:00" };
    assert.equal(isOpen(bar, at("20:00")), true);
    assert.equal(isOpen(bar, at("22:00")), false);
  });

  test("treats equal hours as open all day", () => {
    assert.equal(isOpen({ ...almaty, opens_at: "00:00", closes_at: "00:00" }, at("21:00")), true);
  });
});

describe("deliveryTo", () => {
  const zones = { delivery_zones: [{ district: "Медеуский", minutes: 45, fee: 500 }] };

  test("takes the fee and time of the district's zone", () => {
    assert.deepEqual(deliveryTo(zones, "Абая 10", "Медеуский"), {
      address: "Абая 10",
      district: "Медеуский",
      fee: 500,
      minutes: 45,
    });
  });

  test("is null for a district the restaurant does not deliver to", () => {
    assert.equal(deliveryTo(zones, "Абая 10", "Наурызбайский"), null);
  });
});
