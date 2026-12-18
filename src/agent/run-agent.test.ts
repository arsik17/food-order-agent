import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { z } from "zod";
import { LlmCallError } from "../llm/call.ts";
import type { CompletionRequest, CompletionResult, LlmProvider, ToolCall } from "../llm/types.ts";
import { AGENT_CALL_TIMEOUT_MS, AGENT_GAVE_UP_REPLY, type AgentOptions, runAgent } from "./run-agent.ts";
import type { AgentTool } from "./tools.ts";

// the provider plays back answers prepared by the test, one per call, and remembers every request
function scriptedProvider(answers: Partial<CompletionResult>[]) {
  const requests: CompletionRequest[] = [];
  const provider: LlmProvider = {
    name: "anthropic",
    complete: async (request) => {
      // the agent keeps adding to its messages after the call, so a copy is kept of how they looked at this call
      requests.push({ ...request, messages: structuredClone(request.messages) });
      const answer = answers[requests.length - 1];
      if (!answer) {
        throw new Error("the model was called more times than the test expected");
      }
      return {
        text: "",
        stopReason: "end",
        toolCalls: [],
        inputTokens: 100,
        outputTokens: 10,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        latencyMs: 5,
        ...answer,
      };
    },
  };
  return Object.assign(provider, { requests });
}

function callTool(name: string, input: unknown = {}, id = "call-1"): Partial<CompletionResult> {
  const call: ToolCall = { id, name, input };
  return { stopReason: "tool_use", toolCalls: [call] };
}

function fakeTool(name: string, run: AgentTool["run"]) {
  const inputs: unknown[] = [];
  const tool: AgentTool = {
    name,
    description: name,
    inputSchema: z.object({}),
    run: async (input) => {
      inputs.push(input);
      return run(input);
    },
  };
  return Object.assign(tool, { inputs });
}

const zones = fakeTool("get_restaurant_info", async () => '{"delivery_zones":[{"district":"Медеуский","minutes":45}]}');

function options(provider: LlmProvider, extra: Partial<AgentOptions> = {}): AgentOptions {
  return {
    provider,
    model: "claude-haiku-5-5",
    system: "rules",
    history: [],
    question: "сколько ждать доставку в Медеуский?",
    tools: [zones],
    maxSteps: 4,
    ...extra,
  };
}

describe("runAgent", () => {
  test("answers right away when no tool is needed", async () => {
    const provider = scriptedProvider([{ text: "Здравствуйте!" }]);
    const run = await runAgent(options(provider));
    assert.equal(run.reply, "Здравствуйте!");
    assert.equal(run.calls.length, 1);
    assert.deepEqual(run.toolCalls, []);
  });

  test("runs a tool, gives the result back to the model, then answers", async () => {
    const provider = scriptedProvider([callTool("get_restaurant_info"), { text: "Около 45 минут." }]);
    const run = await runAgent(options(provider));

    assert.equal(run.reply, "Около 45 минут.");
    assert.equal(run.calls.length, 2);
    assert.deepEqual(run.toolCalls, [{ name: "get_restaurant_info", isError: false }]);

    // the second request carries the model's tool call and then the tool result for that call
    const second = provider.requests[1]?.messages ?? [];
    const last = second.at(-1);
    assert.equal(second.at(-2)?.role, "assistant");
    assert.ok(last?.role === "tool");
    assert.equal(last.results[0]?.callId, "call-1");
    assert.match(last.results[0]?.content ?? "", /Медеуский/);
  });

  test("offers the tools on every call and puts the history and question into the first message", async () => {
    const provider = scriptedProvider([{ text: "ok" }]);
    await runAgent(options(provider, { history: [{ role: "customer", text: "плов" }] }));
    const request = provider.requests[0];
    assert.deepEqual(
      request?.tools?.map((tool) => tool.name),
      ["get_restaurant_info"],
    );
    const first = request?.messages[0];
    assert.ok(first?.role === "user");
    assert.match(first.content, /плов/);
    assert.match(first.content, /Медеуский/);
  });

  test("tells the model what the bot already answered to the order part", async () => {
    const provider = scriptedProvider([{ text: "ok" }]);
    await runAgent({ ...options(provider), alreadyAnswered: "Ваш заказ: Плов x1" });
    const first = provider.requests[0]?.messages[0];
    assert.ok(first?.role === "user");
    assert.match(first.content, /already answered the order part[\s\S]*Ваш заказ: Плов x1/);
  });

  test("gives every call a short timeout, so a stalled provider does not keep the customer waiting", async () => {
    const provider = scriptedProvider([{ text: "ok" }]);
    await runAgent(options(provider));
    assert.equal(provider.requests[0]?.timeoutMs, AGENT_CALL_TIMEOUT_MS);
  });

  test("keeps the paid steps when a later call fails, so they still reach the log", async () => {
    const provider = scriptedProvider([callTool("get_restaurant_info")]);
    const error = await runAgent(options(provider)).catch((caught: unknown) => caught);
    assert.ok(error instanceof LlmCallError);
    assert.equal(error.calls.length, 2);
    assert.equal(error.calls[0]?.inputTokens, 100);
    assert.equal(error.calls[1]?.costUsd, 0);
  });

  test("caps the length of every answer", async () => {
    const provider = scriptedProvider([{ text: "ok" }]);
    await runAgent(options(provider));
    assert.equal(provider.requests[0]?.maxTokens, 1000);
  });

  test("tells the model about a tool that does not exist instead of throwing", async () => {
    const provider = scriptedProvider([callTool("delete_everything"), { text: "Не могу." }]);
    const run = await runAgent(options(provider));
    assert.equal(run.reply, "Не могу.");
    assert.deepEqual(run.toolCalls, [{ name: "delete_everything", isError: true }]);
    const last = provider.requests[1]?.messages.at(-1);
    assert.ok(last?.role === "tool" && last.results[0]?.isError === true);
  });

  test("gives a failed tool back to the model as an error, without the internal message", async (t) => {
    const logged = t.mock.method(console, "error", () => {});
    const broken = fakeTool("get_restaurant_info", async () => {
      throw new Error('relation "restaurants" does not exist');
    });
    const provider = scriptedProvider([callTool("get_restaurant_info"), { text: "Сейчас не могу проверить." }]);
    const run = await runAgent(options(provider, { tools: [broken] }));
    assert.equal(run.reply, "Сейчас не могу проверить.");
    assert.deepEqual(run.toolCalls, [{ name: "get_restaurant_info", isError: true }]);
    const toolMessage = JSON.stringify(provider.requests[1]?.messages.at(-1));
    assert.ok(!toolMessage.includes("relation"), toolMessage);
    assert.ok(toolMessage.includes("not available right now"), toolMessage);
    assert.equal(logged.mock.callCount(), 1);
  });

  test("tells the model what was wrong with its input", async () => {
    const strict = fakeTool("get_menu", async (input) => {
      z.object({ category: z.string() }).parse(input);
      return "[]";
    });
    const provider = scriptedProvider([callTool("get_menu", { category: 5 }), { text: "ok" }]);
    await runAgent(options(provider, { tools: [strict] }));
    const toolMessage = JSON.stringify(provider.requests[1]?.messages.at(-1));
    assert.ok(toolMessage.includes("wrong input"), toolMessage);
  });

  test("runs every tool the model asks for in one turn", async () => {
    const menu = fakeTool("get_menu", async () => "[]");
    const provider = scriptedProvider([
      {
        stopReason: "tool_use",
        toolCalls: [
          { id: "a", name: "get_menu", input: {} },
          { id: "b", name: "get_restaurant_info", input: {} },
        ],
      },
      { text: "Готово." },
    ]);
    const run = await runAgent(options(provider, { tools: [menu, zones] }));
    assert.equal(run.toolCalls.length, 2);
    const last = provider.requests[1]?.messages.at(-1);
    assert.ok(last?.role === "tool");
    assert.deepEqual(
      last.results.map((result) => result.callId),
      ["a", "b"],
    );
  });

  test("stops at the step limit with a safe reply", async () => {
    const provider = scriptedProvider([
      callTool("get_restaurant_info", {}, "1"),
      callTool("get_restaurant_info", {}, "2"),
      callTool("get_restaurant_info", {}, "3"),
    ]);
    const run = await runAgent(options(provider, { maxSteps: 3 }));
    assert.equal(run.reply, AGENT_GAVE_UP_REPLY);
    assert.equal(run.calls.length, 3);
  });

  test("gives up safely when the model stops for another reason", async () => {
    const provider = scriptedProvider([{ stopReason: "max_tokens", text: "обрезанный отв" }]);
    const run = await runAgent(options(provider));
    assert.equal(run.reply, AGENT_GAVE_UP_REPLY);
    assert.equal(run.calls.length, 1);
  });
});
