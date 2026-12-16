import { readFileSync } from "node:fs";
import { menuSchema } from "../src/domain/menu.ts";
import { loadFixtures } from "../src/evals/fixture.ts";
import { type ModelSummary, summarize, toMarkdown } from "../src/evals/report.ts";
import { assess, type CaseResult } from "../src/evals/run.ts";

// re-scores saved runs with the current scorer, so a change in scoring does not mean paying for model calls again
const files = process.argv.slice(2);
if (files.length === 0) {
  throw new Error("usage: npm run eval:report -- evals/results/<file>.json [...]");
}

const menu = menuSchema.parse(JSON.parse(readFileSync("evals/menu.small.json", "utf8"))).items;
const fixtures = new Map(loadFixtures("evals/fixtures", menu).map((fixture) => [fixture.id, fixture]));

type SavedRun = { runs: number; results: Record<string, CaseResult[]> };

const summaries: ModelSummary[] = [];
for (const file of files) {
  const saved = JSON.parse(readFileSync(file, "utf8")) as SavedRun;
  for (const results of Object.values(saved.results)) {
    const rescored = results.map((result) => {
      const fixture = fixtures.get(result.fixtureId);
      if (!fixture) {
        throw new Error(`${file}: fixture ${result.fixtureId} no longer exists`);
      }
      return result.decision
        ? { ...result, ...assess(result.decision, fixture.expected) }
        : { ...result, critical: false };
    });
    summaries.push(summarize(rescored, saved.runs));
  }
}

console.log(toMarkdown(summaries));
