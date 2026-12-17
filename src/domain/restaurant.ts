import { z } from "zod";

const time = z.string().regex(/^\d{2}:\d{2}$/);

export const restaurantInfoSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  phone: z.string().min(1),
  timezone: z.string().min(1),
  opens_at: time,
  closes_at: time,
  // in tenge, the smallest order the restaurant delivers
  min_order: z.number().int().nonnegative(),
  payment_methods: z.array(z.string().min(1)).min(1),
  delivery_zones: z
    .array(
      z.object({
        district: z.string().min(1),
        minutes: z.number().int().positive(),
        fee: z.number().int().nonnegative(),
      }),
    )
    .min(1),
});

export type RestaurantInfo = z.infer<typeof restaurantInfoSchema>;

// the time in the restaurant's own timezone decides, not the server's. equal hours mean open all day,
// and a restaurant open past midnight has closes_at before opens_at
export function isOpen(info: Pick<RestaurantInfo, "timezone" | "opens_at" | "closes_at">, now: Date): boolean {
  const local = now.toLocaleTimeString("en-GB", {
    timeZone: info.timezone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const { opens_at: opens, closes_at: closes } = info;
  if (opens === closes) {
    return true;
  }
  return opens < closes ? local >= opens && local < closes : local >= opens || local < closes;
}
