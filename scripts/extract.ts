import { readFileSync } from "node:fs";
import { config } from "../src/config.ts";
import { menuSchema } from "../src/domain/menu.ts";
import { extractOrder } from "../src/extraction/extract-order.ts";
import { createAnthropicProvider } from "../src/llm/anthropic.ts";
import { MODELS, type ModelId } from "../src/llm/models.ts";

const [message, model = "claude-haiku-5-5"] = process.argv.slice(2);
if (!message) {
  throw new Error('usage: npm run extract -- "message" [model]');
}
if (!(model in MODELS)) {
  throw new Error(`unknown model ${model}, expected one of: ${Object.keys(MODELS).join(", ")}`);
}

const menu = menuSchema.parse(JSON.parse(readFileSync("data/menu.json", "utf8")));
const provider = createAnthropicProvider(config.ANTHROPIC_API_KEY);

const outcome = await extractOrder(provider, model as ModelId, { menu: menu.items, message });
console.log(JSON.stringify(outcome, null, 2));
