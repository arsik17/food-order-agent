import type pg from "pg";
import type { LlmCallLog } from "../../ordering/store.ts";

export async function logLlmCall(db: pg.Pool, log: LlmCallLog): Promise<void> {
  const { call } = log;
  await db.query(
    `insert into llm_calls
       (order_id, purpose, provider, model, prompt_version,
        input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
        latency_ms, cost_usd, status, error, response, customer_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
    [
      log.orderId,
      log.purpose,
      call.provider,
      call.model,
      call.promptVersion,
      call.inputTokens,
      call.outputTokens,
      call.cacheReadTokens,
      call.cacheWriteTokens,
      call.latencyMs,
      call.costUsd,
      log.error === null ? "ok" : "error",
      log.error,
      call.response,
      log.customerId,
    ],
  );
}

// what all model calls cost since a moment, across restaurants: the budget is one api account
export async function costSince(db: pg.Pool, since: Date): Promise<number> {
  const { rows } = await db.query<{ total: string | null }>(
    "select sum(cost_usd) as total from llm_calls where created_at > $1",
    [since],
  );
  return Number(rows[0]?.total ?? 0);
}
