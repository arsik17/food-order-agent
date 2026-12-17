import { createHash } from "node:crypto";
import type { MenuItem } from "../domain/menu.ts";
import { type Fixture, referencedIds } from "./fixture.ts";

// a smaller menu cut from the large one, to see how size changes accuracy and cost. every dish a fixture
// refers to stays, so the right answers do not change. the rest is filled with the same dishes on every run
export function menuSubset(menu: MenuItem[], fixtures: Fixture[], size: number): MenuItem[] {
  const needed = new Set(fixtures.flatMap((fixture) => referencedIds(fixture.expected)));
  if (size < needed.size) {
    throw new Error(`the fixtures need ${needed.size} dishes, a menu of ${size} cannot hold them`);
  }
  // a hash instead of a random shuffle: the same size gives the same menu, so runs can be compared
  const fillers = menu
    .filter((item) => !needed.has(item.id))
    .toSorted((a, b) => hash(a.id).localeCompare(hash(b.id)))
    .slice(0, size - needed.size)
    .map((item) => item.id);
  const kept = new Set([...needed, ...fillers]);
  return menu.filter((item) => kept.has(item.id));
}

function hash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
