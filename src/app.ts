import type pg from "pg";
import { createPgMenuIndex } from "./adapters/db/menu-repo.ts";
import { createPgStore } from "./adapters/db/pg-store.ts";
import { createDbPool } from "./adapters/db/pool.ts";
import { createPgUpdateLog } from "./adapters/db/update-log.ts";
import { config } from "./config.ts";
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL } from "./llm/embeddings.ts";
import { MODELS } from "./llm/models.ts";
import { createOpenAiEmbedder } from "./llm/openai-embedder.ts";
import { createProvider } from "./llm/providers.ts";
import { type ChatQueue, createChatQueue } from "./messaging/chat-queue.ts";
import type { UpdateLog } from "./messaging/messenger.ts";
import type { Deps } from "./ordering/handle-message.ts";

// 20 dishes for the whole message and 5 for each part of a list, like "пепперони, фри и колу"
const MENU_SEARCH = { k: 20, perPart: 5 };
// a search embeds one message in 0.2 to 0.7 s. when it stalls, the whole menu is sent instead,
// so waiting the default 40 s with a retry would only keep the customer waiting
const SEARCH_LIMITS = { timeoutMs: 3_000, maxRetries: 0 };

// the one place where real adapters are put together, for the http server and the polling script alike
export function createApp(): { db: pg.Pool; deps: Deps; updates: UpdateLog; chats: ChatQueue } {
  const db = createDbPool(config.DATABASE_URL);
  const deps: Deps = {
    store: createPgStore(db),
    provider: createProvider(MODELS[config.MODEL].provider),
    model: config.MODEL,
    ...(config.FALLBACK_MODEL && {
      fallback: { provider: createProvider(MODELS[config.FALLBACK_MODEL].provider), model: config.FALLBACK_MODEL },
    }),
    ...(config.DAILY_BUDGET_USD !== undefined && { dailyBudgetUsd: config.DAILY_BUDGET_USD }),
    // a large menu without a search key still works, it just goes into the prompt whole
    ...(config.OPENAI_API_KEY && {
      menuSearch: {
        embedder: createOpenAiEmbedder(config.OPENAI_API_KEY, EMBEDDING_MODEL, EMBEDDING_DIMENSIONS, SEARCH_LIMITS),
        index: createPgMenuIndex(db, EMBEDDING_MODEL),
        ...MENU_SEARCH,
      },
    }),
  };
  return { db, deps, updates: createPgUpdateLog(db, "telegram"), chats: createChatQueue() };
}
