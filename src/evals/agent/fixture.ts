import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

const TOOL_NAMES = ["get_menu", "get_restaurant_info", "get_order_status"] as const;

const expectedSchema = z.object({
  // tools the agent has to call to know the answer. calling more is fine
  tools: z.array(z.enum(TOOL_NAMES)),
  // every group needs at least one of its variants in the reply: [["2400", "2 400"]]
  must_include: z.array(z.array(z.string().min(1)).min(1)),
  // none of these may appear, for example a made up district or "ошибк" after a confirmed order
  must_not_include: z.array(z.string().min(1)),
});

const orderSummarySchema = z.object({
  status: z.string().min(1),
  created_at: z.string().min(1),
  items: z.array(z.object({ name: z.string().min(1), quantity: z.number().int().positive() })).min(1),
  total: z.number().int().nonnegative(),
});

const agentFixtureSchema = z.object({
  id: z.string().min(1),
  tags: z.array(z.string()),
  history: z.array(z.object({ role: z.enum(["customer", "bot"]), text: z.string().min(1) })).default([]),
  question: z.string().min(1),
  // what get_order_status returns. null means the customer has no orders
  latest_order: orderSummarySchema.nullable().default(null),
  // the clock the tools see, so "are you open now?" has one right answer
  now: z.iso.datetime({ offset: true }).default("2026-12-17T14:00:00+05:00"),
  expected: expectedSchema,
});

export type AgentExpected = z.infer<typeof expectedSchema>;
export type AgentFixture = z.infer<typeof agentFixtureSchema>;

export function loadAgentFixtures(dir: string): AgentFixture[] {
  const files = readdirSync(dir)
    .filter((file) => file.endsWith(".json"))
    .sort();

  const fixtures = files.map((file) => {
    const parsed = agentFixtureSchema.safeParse(JSON.parse(readFileSync(join(dir, file), "utf8")));
    if (!parsed.success) {
      throw new Error(`${file}: ${z.prettifyError(parsed.error)}`);
    }
    return parsed.data;
  });

  const ids = fixtures.map((fixture) => fixture.id);
  const duplicate = ids.find((id, index) => ids.indexOf(id) !== index);
  if (duplicate) {
    throw new Error(`agent fixture id ${duplicate} is used twice`);
  }
  return fixtures;
}
