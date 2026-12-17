import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { EMBEDDING_DIMENSIONS, EMBEDDING_MODEL, type Embedder } from "../llm/embeddings.ts";

const cacheSchema = z.object({
  model: z.literal(EMBEDDING_MODEL),
  dimensions: z.literal(EMBEDDING_DIMENSIONS),
  vectors: z.record(z.string(), z.array(z.number())),
});

// the queries of the fixtures are the same in every run, so their vectors are kept in a file and the
// embeddings api is called only for a new query. a cache from another model is dropped, not mixed in
export function createCachedEmbedder(inner: Embedder | null, path: string): Embedder & { save(): void } {
  const loaded = existsSync(path) ? cacheSchema.safeParse(JSON.parse(readFileSync(path, "utf8"))) : null;
  const vectors = new Map(Object.entries(loaded?.success ? loaded.data.vectors : {}));
  let changed = false;

  return {
    provider: "openai",
    model: EMBEDDING_MODEL,

    async embed(texts) {
      const missing = [...new Set(texts.filter((text) => !vectors.has(text)))];
      let tokens = 0;
      let latencyMs = 0;
      let costUsd = 0;
      if (missing.length > 0) {
        if (!inner) {
          throw new Error(`no cached vector for "${missing[0]}" and OPENAI_API_KEY is not set`);
        }
        const result = await inner.embed(missing, "query");
        missing.forEach((text, index) => {
          vectors.set(
            text,
            (result.vectors[index] ?? []).map((value) => Number(value.toFixed(5))),
          );
        });
        ({ tokens, latencyMs, costUsd } = result);
        changed = true;
      }
      return { vectors: texts.map((text) => vectors.get(text) ?? []), tokens, latencyMs, costUsd };
    },

    save() {
      if (!changed) {
        return;
      }
      const sorted = Object.fromEntries([...vectors].toSorted(([a], [b]) => a.localeCompare(b)));
      writeFileSync(
        path,
        `${JSON.stringify({ model: EMBEDDING_MODEL, dimensions: EMBEDDING_DIMENSIONS, vectors: sorted })}\n`,
      );
    },
  };
}
