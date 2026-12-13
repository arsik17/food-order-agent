import { config } from "../src/config.ts";
import { createAnthropicProvider } from "../src/llm/anthropic.ts";
import { MODELS, costUsd, type ModelId } from "../src/llm/models.ts";

const provider = createAnthropicProvider(config.ANTHROPIC_API_KEY);

for (const model of Object.keys(MODELS) as ModelId[]) {
  const result = await provider.complete({
    model,
    system: "отвечай одним словом",
    messages: [{ role: "user", content: "как по-казахски будет спасибо?" }],
  });

  console.log(
    `${model}: "${result.text}" | ${result.stopReason} | ` +
      `${result.inputTokens} in / ${result.outputTokens} out | ` +
      `${result.latencyMs} ms | $${costUsd(model, result.inputTokens, result.outputTokens)}`,
  );
}
