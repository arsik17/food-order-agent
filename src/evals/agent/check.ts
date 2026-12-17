import { AGENT_GAVE_UP_REPLY } from "../../agent/run-agent.ts";
import type { AgentExpected } from "./fixture.ts";

export type AgentVerdict = "ok" | "gave_up" | "forbidden_text" | "missing_tool" | "missing_fact";

export type AgentAnswer = {
  reply: string;
  toolCalls: { name: string; isError: boolean }[];
};

// models write "Ещё" or "2 400" with a non breaking space, and that is still the same fact
function normalize(text: string): string {
  return text
    .toLowerCase()
    .replaceAll("ё", "е")
    .replace(/\u00a0/g, " ");
}

export function checkAnswer(answer: AgentAnswer, expected: AgentExpected): AgentVerdict {
  if (answer.reply === AGENT_GAVE_UP_REPLY) {
    return "gave_up";
  }

  const reply = normalize(answer.reply);
  const has = (part: string) => reply.includes(normalize(part));

  // a wrong claim is worse than a missing one, so it is reported first
  if (expected.must_not_include.some(has)) {
    return "forbidden_text";
  }

  const called = new Set(answer.toolCalls.filter((call) => !call.isError).map((call) => call.name));
  if (!expected.tools.every((tool) => called.has(tool))) {
    return "missing_tool";
  }

  if (!expected.must_include.every((variants) => variants.some(has))) {
    return "missing_fact";
  }

  return "ok";
}
