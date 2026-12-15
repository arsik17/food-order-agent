import type pg from "pg";
import type { LlmCall } from "../../llm/types.ts";

export type LlmCallLog = {
  call: LlmCall;
  purpose: "extract_order";
  // null when the call did not end in an order, a clarify or a broken answer
  orderId: string | null;
  error: string | null;
};

export async function logLlmCall(db: pg.Pool, log: LlmCallLog): Promise<void> {
  const { call } = log;
  await db.query(
    `insert into llm_calls
       (order_id, purpose, provider, model, prompt_version,
        input_tokens, output_tokens, latency_ms, cost_usd, status, error, response)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
    [
      log.orderId,
      log.purpose,
      call.provider,
      call.model,
      call.promptVersion,
      call.inputTokens,
      call.outputTokens,
      call.latencyMs,
      call.costUsd,
      log.error === null ? "ok" : "error",
      log.error,
      call.response,
    ],
  );
}
