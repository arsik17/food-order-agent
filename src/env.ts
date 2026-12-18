import { z } from "zod";
import { DEFAULT_MODEL, MODELS, type ModelId } from "./llm/models.ts";

// "KEY=" copied from .env.example means the value is not set, not that it is an empty string
function optional<T extends z.ZodType>(schema: T) {
  return z.preprocess((value) => (value === "" ? undefined : value), schema.optional());
}

const modelId = z.enum(Object.keys(MODELS) as [ModelId, ...ModelId[]]);

const flag = z
  .enum(["true", "false"])
  .default("false")
  .transform((value) => value === "true");

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  ANTHROPIC_API_KEY: z.string().min(1),
  // only needed when a gemini model is used
  GEMINI_API_KEY: optional(z.string().min(1)),
  // only needed when an openai model is used
  OPENAI_API_KEY: optional(z.string().min(1)),
  MODEL: modelId.default(DEFAULT_MODEL),
  // used only when the main model's provider fails or times out, so it should be another provider
  FALLBACK_MODEL: optional(modelId),
  PORT: z.coerce.number().int().positive().default(3000),
  // local development listens on this machine only, a host like render needs 0.0.0.0
  HOST: z.string().min(1).default("127.0.0.1"),
  // POST /message takes any chat id without a check, so it exists only when turned on for local testing
  ENABLE_TEST_ROUTE: flag,
  // the most all model calls may cost in 24 hours, in dollars. leave it unset only on a machine nobody else can reach
  DAILY_BUDGET_USD: optional(z.coerce.number().positive()),
  // runs the crm delivery inside the web server, for a host that gives one process. otherwise npm run crm:worker
  RUN_CRM_WORKER: flag,
  // one bot serves one restaurant
  TELEGRAM_BOT_TOKEN: optional(z.string().min(1)),
  TELEGRAM_RESTAURANT_ID: z.string().min(1).default("demo-almaty"),
  // telegram puts it into a header of every webhook call, so nobody else can post to the webhook
  TELEGRAM_WEBHOOK_SECRET: optional(z.string().min(32)),
  // where confirmed orders go, and the key that signs them so the crm can check they come from us
  CRM_WEBHOOK_URL: optional(z.url()),
  CRM_WEBHOOK_SECRET: optional(z.string().min(32)),
});

// a host other than this machine means anyone on the internet can reach the server
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "::1"];

// rules between settings, checked at start so a wrong deploy stops at once instead of failing on some later request
const checkedEnvSchema = envSchema.superRefine((env, ctx) => {
  const problem = (message: string) => ctx.addIssue({ code: "custom", message });
  const isPublic = !LOCAL_HOSTS.includes(env.HOST);
  if (isPublic && env.DAILY_BUDGET_USD === undefined) {
    problem("DAILY_BUDGET_USD is required when the server is reachable from outside");
  }
  if (isPublic && env.ENABLE_TEST_ROUTE) {
    problem("ENABLE_TEST_ROUTE takes any chat id without a check, so it is only for a local server");
  }
  // long polling needs no secret, but a public webhook without one answers 404 to telegram
  if (isPublic && env.TELEGRAM_BOT_TOKEN && !env.TELEGRAM_WEBHOOK_SECRET) {
    problem("TELEGRAM_WEBHOOK_SECRET is required for a public telegram webhook");
  }
  if (env.RUN_CRM_WORKER && (!env.CRM_WEBHOOK_URL || !env.CRM_WEBHOOK_SECRET)) {
    problem("RUN_CRM_WORKER needs CRM_WEBHOOK_URL and CRM_WEBHOOK_SECRET");
  }
  // a deal carries the customer's address, so outside this machine it goes over https only
  if (isPublic && env.CRM_WEBHOOK_URL && !env.CRM_WEBHOOK_URL.startsWith("https://")) {
    problem("CRM_WEBHOOK_URL must be https when the server is reachable from outside");
  }
});

export type Config = z.infer<typeof envSchema>;

export function parseConfig(env: Record<string, string | undefined>): Config {
  return checkedEnvSchema.parse(env);
}
