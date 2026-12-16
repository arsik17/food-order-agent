import { z } from "zod";

const envSchema = z.object({
  DATABASE_URL: z.string().min(1),
  ANTHROPIC_API_KEY: z.string().min(1),
  // only needed when a gemini model is used
  GEMINI_API_KEY: z.string().min(1).optional(),
  // only needed when an openai model is used
  OPENAI_API_KEY: z.string().min(1).optional(),
  PORT: z.coerce.number().int().positive().default(3000),
});

export const config = envSchema.parse(process.env);
