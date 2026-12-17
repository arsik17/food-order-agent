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

type SavedRun = { menu?: "small" | "large"; runs: number; results: Record<string, CaseResult[]> };

// runs saved before the large menu existed have no menu field and used the small one
function fixturesFor(menuName: "small" | "large") {
  const paths =
    menuName === "large"
      ? { menu: "data/menu.large.json", fixtures: "evals/fixtures-large" }
      : { menu: "data/menu.json", fixtures: "evals/fixtures" };
  const menu = menuSchema.parse(JSON.parse(readFileSync(paths.menu, "utf8"))).items;
  return new Map(loadFixtures(paths.fixtures, menu).map((fixture) => [fixture.id, fixture]));
}

const summaries: ModelSummary[] = [];
for (const file of files) {
  const saved = JSON.parse(readFileSync(file, "utf8")) as SavedRun;
  const fixtures = fixturesFor(saved.menu ?? "small");
  for (const results of Object.values(saved.results)) {
    const rescored = results.map((result) => {
      const fixture = fixtures.get(result.fixtureId);
      if (!fixture) {
        throw new Error(`${file}: fixture ${result.fixtureId} no longer exists`);
      }
      return result.decision
        ? {
            ...result,
            ...assess(result.decision, fixture.expected, {
              expected: fixture.has_question,
              actual: result.hasQuestion ?? null,
            }),
          }
        : { ...result, critical: false };
    });
    summaries.push(summarize(rescored, saved.runs));
  }
}

console.log(toMarkdown(summaries));
