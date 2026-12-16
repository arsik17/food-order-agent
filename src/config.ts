import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  ANTHROPIC_API_KEY: z.string().min(1),
  // only needed when a gemini model is used
  GEMINI_API_KEY: z.string().min(1).optional(),
  // only needed when an openai model is used
  OPENAI_API_KEY: z.string().min(1).optional(),
  PORT: z.coerce.number().int().positive().default(3000),
  // POST /message takes any chat id without a check, so it exists only when turned on for local testing
  ENABLE_TEST_ROUTE: z.enum(["true", "false"]).default("false").transform((value) => value === "true"),
  // one bot serves one restaurant
  TELEGRAM_BOT_TOKEN: z.string().min(1).optional(),
  TELEGRAM_RESTAURANT_ID: z.string().min(1).default("demo-almaty"),
  // telegram puts it into a header of every webhook call, so nobody else can post to the webhook
  TELEGRAM_WEBHOOK_SECRET: z.string().min(32).optional(),
});

export const config = envSchema.parse(process.env);
