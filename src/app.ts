import pg from "pg";
import { createPgStore } from "./adapters/db/pg-store.ts";
import { createPgUpdateLog } from "./adapters/db/update-log.ts";
import { config } from "./config.ts";
import { createAnthropicProvider } from "./llm/anthropic.ts";
import { DEFAULT_MODEL } from "./llm/models.ts";
import type { UpdateLog } from "./messaging/messenger.ts";
import type { Deps } from "./ordering/handle-message.ts";

// the one place where real adapters are put together, for the http server and the polling script alike
export function createApp(): { db: pg.Pool; deps: Deps; updates: UpdateLog } {
  const db = new pg.Pool({ connectionString: config.DATABASE_URL });
  const deps: Deps = {
    store: createPgStore(db),
    provider: createAnthropicProvider(config.ANTHROPIC_API_KEY),
    model: DEFAULT_MODEL,
  };
  return { db, deps, updates: createPgUpdateLog(db, "telegram") };
}
