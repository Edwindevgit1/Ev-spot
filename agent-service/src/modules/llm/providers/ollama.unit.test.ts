import { describe, expect, it, vi } from "vitest";
import { LlmError } from "../interfaces/ILlmProvider.js";
import { OllamaProvider } from "./ollama.provider.js";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });
const providerWith = (impl: (url: string, init: RequestInit) => Promise<Response>, model = "llama3.2:latest") => {
  const fetchMock = vi.fn(impl);
  return { provider: new OllamaProvider({ baseUrl: "http://ollama.test", model, timeoutMs: 1000 }, fetchMock as unknown as typeof fetch), fetchMock };
};

describe("OllamaProvider.health", () => {
  it("is ready when the configured model is installed", async () => {
    const { provider } = providerWith(async () => json(200, { models: [{ name: "nomic-embed-text:latest" }, { name: "llama3.2:latest", model: "llama3.2:latest" }] }));
    expect(await provider.health(500)).toEqual({ reachable: true, modelAvailable: true, model: "llama3.2:latest" });
  });

  it("treats a model name without a tag as :latest", async () => {
    const { provider } = providerWith(async () => json(200, { models: [{ name: "llama3.2:latest" }] }), "llama3.2");
    expect((await provider.health(500)).modelAvailable).toBe(true);
  });

  it("reports a reachable server without the model", async () => {
    const { provider } = providerWith(async () => json(200, { models: [{ name: "llama3.1:8b" }] }));
    expect(await provider.health(500)).toEqual({ reachable: true, modelAvailable: false, model: "llama3.2:latest" });
  });

  it("never throws when Ollama is down", async () => {
    const { provider } = providerWith(async () => {
      throw new TypeError("fetch failed");
    });
    expect(await provider.health(500)).toEqual({ reachable: false, modelAvailable: false, model: "llama3.2:latest" });
  });
});

describe("OllamaProvider.chat", () => {
  it("sends a non-streaming tool-calling request and returns the tool calls as requests only", async () => {
    const { provider, fetchMock } = providerWith(async () =>
      json(200, {
        model: "llama3.2:latest",
        message: { role: "assistant", content: "", tool_calls: [{ function: { name: "find_stations", arguments: { sortBy: "nearest" } } }, { function: { name: "x", arguments: '{"a":1}' } }] },
        done_reason: "stop",
      }),
    );
    const res = await provider.chat({
      messages: [
        { role: "system", content: "You help drivers." },
        { role: "user", content: "nearest charger" },
      ],
      tools: [{ name: "find_stations", description: "Find stations", parameters: { type: "object", properties: {} } }],
    });
    expect(res.toolCalls).toEqual([
      { name: "find_stations", arguments: { sortBy: "nearest" } },
      { name: "x", arguments: { a: 1 } },
    ]);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("http://ollama.test/api/chat");
    const sent = JSON.parse(String(init.body));
    expect(sent).toMatchObject({ model: "llama3.2:latest", stream: false, options: { temperature: 0.1 } });
    expect(sent.tools[0]).toEqual({ type: "function", function: { name: "find_stations", description: "Find stations", parameters: { type: "object", properties: {} } } });
  });

  it.each([
    [
      "Ollama not running",
      async () => {
        throw new TypeError("fetch failed");
      },
      "unavailable",
    ],
    [
      "a model timeout",
      async () => {
        throw new DOMException("timed out", "TimeoutError");
      },
      "timeout",
    ],
    ["the model not pulled (404)", async () => json(404, { error: "model not found" }), "unavailable"],
    ["a server error", async () => json(500, { error: "out of memory" }), "bad_response"],
    ["an unexpected body", async () => json(200, { nope: true }), "bad_response"],
  ])("throws LlmError for %s", async (_label, impl, kind) => {
    const { provider } = providerWith(impl);
    const err = await provider.chat({ messages: [{ role: "user", content: "hi" }] }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LlmError);
    expect((err as LlmError).kind).toBe(kind);
  });
});

describe("OllamaProvider: request options and response details", () => {
  const reply = (extra: Record<string, unknown> = {}) => ({ model: "llama3.2:latest", message: { role: "assistant", content: "Hello" }, done_reason: "stop", ...extra });

  it("sets the context window, reply length, keep-alive and temperature it was configured with", async () => {
    const fetchMock = vi.fn(async (_u: string, _i: RequestInit) => json(200, reply()));
    const p = new OllamaProvider(
      { baseUrl: "http://ollama.test/", model: "llama3.2:latest", timeoutMs: 1000, numCtx: 8192, maxReplyTokens: 300, keepAlive: "10m", temperature: 0.2 },
      fetchMock as unknown as typeof fetch,
    );
    await p.chat({ messages: [{ role: "user", content: "hi" }] });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("http://ollama.test/api/chat");
    expect(JSON.parse(String(init.body))).toMatchObject({ keep_alive: "10m", options: { temperature: 0.2, num_ctx: 8192, num_predict: 300 } });
  });

  it("a request's own temperature and timeout win over the configured ones", async () => {
    const fetchMock = vi.fn(async (_u: string, _i: RequestInit) => json(200, reply()));
    const p = new OllamaProvider({ baseUrl: "http://ollama.test", model: "m", timeoutMs: 1000, temperature: 0.2 }, fetchMock as unknown as typeof fetch);
    await p.chat({ messages: [{ role: "user", content: "hi" }], temperature: 0 });
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1].body)).options.temperature).toBe(0);
  });

  it("reports token counts and time, in ms", async () => {
    const { provider } = providerWith(async () => json(200, reply({ prompt_eval_count: 812, eval_count: 41, total_duration: 3_456_000_000 })));
    expect((await provider.chat({ messages: [{ role: "user", content: "hi" }] })).usage).toEqual({ promptTokens: 812, replyTokens: 41, totalMs: 3456 });
  });

  it("marks a reply cut off at the length limit as truncated", async () => {
    const { provider } = providerWith(async () => json(200, reply({ done_reason: "length" })));
    const r = await provider.chat({ messages: [{ role: "user", content: "hi" }] });
    expect([r.truncated, r.doneReason]).toEqual([true, "length"]);
    const { provider: ok } = providerWith(async () => json(200, reply()));
    expect((await ok.chat({ messages: [{ role: "user", content: "hi" }] })).truncated).toBe(false);
  });

  it("passes earlier tool calls and tool results back in Ollama's shape", async () => {
    const fetchMock = vi.fn(async (_u: string, _i: RequestInit) => json(200, reply()));
    const p = new OllamaProvider({ baseUrl: "http://ollama.test", model: "m", timeoutMs: 1000 }, fetchMock as unknown as typeof fetch);
    await p.chat({
      messages: [
        { role: "user", content: "nearest?" },
        { role: "assistant", content: "", toolCalls: [{ name: "find_compatible_stations", arguments: { sortBy: "nearest" } }] },
        { role: "tool", content: "1. Hub A", toolName: "find_compatible_stations" },
      ],
    });
    expect(JSON.parse(String(fetchMock.mock.calls[0]![1].body)).messages.slice(1)).toEqual([
      { role: "assistant", content: "", tool_calls: [{ function: { name: "find_compatible_stations", arguments: { sortBy: "nearest" } } }] },
      { role: "tool", content: "1. Hub A", tool_name: "find_compatible_stations" },
    ]);
  });
});
