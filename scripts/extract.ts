import { readFileSync } from "node:fs";
import { config } from "../src/config.ts";
import { menuSchema } from "../src/domain/menu.ts";
import { restaurantInfoSchema } from "../src/domain/restaurant.ts";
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

const districts = restaurantInfoSchema
  .parse(JSON.parse(readFileSync("data/restaurant.json", "utf8")))
  .delivery_zones.map((zone) => zone.district);
const outcome = await extractOrder(provider, model as ModelId, { menu: menu.items, districts, message });
console.log(JSON.stringify(outcome, null, 2));
