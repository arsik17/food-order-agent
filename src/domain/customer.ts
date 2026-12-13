import type { Allergen } from "./menu.ts";

export type Customer = {
  id: string;
  allergies: Allergen[];
};
