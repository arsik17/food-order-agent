import { z } from "zod";
import type { DialogMessage } from "../domain/dialog.ts";
import { buildUserContent } from "../extraction/prompt.ts";
import { failedLlmCall, LlmCallError, toLlmCall } from "../llm/call.ts";
import type { ModelId } from "../llm/models.ts";
import type { ChatMessage, CompletionResult, LlmCall, LlmProvider, ToolResult } from "../llm/types.ts";
import { log } from "../logger.ts";
import { AGENT_PROMPT_VERSION } from "./prompt.ts";
import type { AgentTool } from "./tools.ts";

export const AGENT_GAVE_UP_REPLY = "Не получилось найти ответ. Попробуйте, пожалуйста, спросить по-другому.";

// an agent call has no json schema to compile and answers in a few seconds. the default 40 s timeout is there for
// the first schema call, and on an agent call it kept customers waiting 42 s when the provider stalled
export const AGENT_CALL_TIMEOUT_MS = 15_000;
// an answer is a few short sentences, about 200 tokens. the cap keeps a request for a long text cheap
const AGENT_MAX_TOKENS = 1000;

export type AgentOptions = {
  provider: LlmProvider;
  model: ModelId;
  system: string;
  history: DialogMessage[];
  question: string;
  // what the bot already answered to the order part of the same message. without it the agent once told
  // a customer to ask for "no onion" in the order, right under a summary that had already left the onion out
  alreadyAnswered?: string;
  tools: AgentTool[];
  // the most model calls one question may take, so a model stuck in a loop cannot spend money forever
  maxSteps: number;
};

export type AgentRun = {
  reply: string;
  // every model call of this question, for the llm_calls log
  calls: LlmCall[];
  // every tool the model asked for, in order, for logs and evals
  toolCalls: { name: string; isError: boolean }[];
};

export async function runAgent(options: AgentOptions): Promise<AgentRun> {
  const handled = options.alreadyAnswered
    ? `\n\nThe bot has already answered the order part of this message with:\n${options.alreadyAnswered}\nAnswer only the rest, in one short sentence, and do not repeat, doubt or add to what that answer did.`
    : "";
  const messages: ChatMessage[] = [
    { role: "user", content: `${buildUserContent(options.history, options.question)}${handled}` },
  ];
  const calls: LlmCall[] = [];
  const toolCalls: AgentRun["toolCalls"] = [];

  for (let step = 0; step < options.maxSteps; step++) {
    const startedAt = performance.now();
    let result: CompletionResult;
    try {
      result = await options.provider.complete({
        model: options.model,
        system: options.system,
        messages,
        tools: options.tools,
        timeoutMs: AGENT_CALL_TIMEOUT_MS,
        maxTokens: AGENT_MAX_TOKENS,
      });
    } catch (error) {
      const latencyMs = Math.round(performance.now() - startedAt);
      const failed = failedLlmCall(options.provider, options.model, AGENT_PROMPT_VERSION, latencyMs);
      throw new LlmCallError(error, [...calls, failed]);
    }

    calls.push(toLlmCall(options.provider, options.model, AGENT_PROMPT_VERSION, result));

    if (result.stopReason === "end") {
      return { reply: result.text, calls, toolCalls };
    }

    if (result.stopReason !== "tool_use") return { reply: AGENT_GAVE_UP_REPLY, calls, toolCalls };

    messages.push({
      role: "assistant",
      content: result.text,
      toolCalls: result.toolCalls,
      providerData: result.providerData,
    });

    const results: ToolResult[] = [];
    for (const call of result.toolCalls) {
      const tool = options.tools.find((candidate) => candidate.name === call.name);
      if (!tool) {
        toolCalls.push({ name: call.name, isError: true });
        results.push({ callId: call.id, content: `unknown tool ${call.name}`, isError: true });
        continue;
      }
      try {
        const content = await tool.run(call.input);
        toolCalls.push({ name: tool.name, isError: false });
        results.push({ callId: call.id, content });
      } catch (error) {
        // a wrong input is the model's to fix, so it sees what was wrong. anything else, like a database
        // error, stays in the log: the model could repeat its text to the customer
        const content =
          error instanceof z.ZodError
            ? `wrong input: ${z.prettifyError(error)}`
            : `${tool.name} is not available right now`;
        if (!(error instanceof z.ZodError)) {
          log.error("agent tool failed", error, { tool: tool.name });
        }
        toolCalls.push({ name: tool.name, isError: true });
        results.push({ callId: call.id, content, isError: true });
      }
    }
    messages.push({ role: "tool", results });
  }

  return { reply: AGENT_GAVE_UP_REPLY, calls, toolCalls };
}
