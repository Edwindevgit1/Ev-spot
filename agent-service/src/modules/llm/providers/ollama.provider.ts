import { z } from "zod";
import { type ILlmProvider, LlmError, type LlmChatRequest, type LlmChatResponse, type LlmHealth, type LlmMessage, type LlmToolCall } from "../interfaces/ILlmProvider.js";

const tagsSchema = z.object({ models: z.array(z.object({ name: z.string(), model: z.string().optional() })) });

const toolCallSchema = z.object({ function: z.object({ name: z.string(), arguments: z.unknown() }) });
const chatSchema = z.object({
  model: z.string(),
  message: z.object({
    role: z.string(),
    content: z.string().default(""),
    tool_calls: z.array(toolCallSchema).optional(),
  }),
  done_reason: z.string().optional(),
  prompt_eval_count: z.number().optional(),
  eval_count: z.number().optional(),
  total_duration: z.number().optional(),
});

const isTimeout = (e: unknown): boolean => e instanceof DOMException && (e.name === "TimeoutError" || e.name === "AbortError");

/** "llama3.2" and "llama3.2:latest" name the same model in Ollama. */
const sameModel = (a: string, b: string): boolean => {
  const norm = (m: string) => (m.includes(":") ? m : `${m}:latest`);
  return norm(a) === norm(b);
};

/** Ollama returns arguments as an object. Some models put a JSON string there instead; that is parsed, anything else kept as is. */
const parseArguments = (raw: unknown): unknown => {
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
};

const toOllamaMessage = (m: LlmMessage) => ({
  role: m.role,
  content: m.content,
  ...(m.toolCalls?.length ? { tool_calls: m.toolCalls.map((c) => ({ function: { name: c.name, arguments: c.arguments } })) } : {}),
  ...(m.toolName ? { tool_name: m.toolName } : {}),
});

export interface OllamaOptions {
  baseUrl: string;
  model: string;
  /** Longest wait for one reply, unless the request asks for less. */
  timeoutMs: number;
  /**
   * Context window in tokens. Set explicitly: Ollama's default is far below what the model supports, and a prompt that
   * does not fit is cut silently, which would drop the tool schemas or the conversation.
   */
  numCtx?: number;
  /** Most tokens in one reply. Keeps a slow laptop model from rambling. */
  maxReplyTokens?: number;
  /** How long Ollama keeps the model loaded after a call (e.g. "10m"), so the next turn does not wait for a reload. */
  keepAlive?: string;
  temperature?: number;
}

/**
 * Ollama through its HTTP API (/api/chat with tools, /api/tags), using Node's built-in fetch. No SDK: the API used here is
 * two endpoints, and a plain client is easy to test and to replace.
 */
export class OllamaProvider implements ILlmProvider {
  readonly provider = "ollama";
  readonly model: string;
  private _baseUrl: string;

  constructor(
    private _options: OllamaOptions,
    private _fetch: typeof fetch = globalThis.fetch,
  ) {
    this.model = _options.model;
    this._baseUrl = _options.baseUrl.replace(/\/+$/, "");
  }

  async chat(request: LlmChatRequest): Promise<LlmChatResponse> {
    const body = {
      model: this.model,
      stream: false,
      messages: request.messages.map(toOllamaMessage),
      ...(request.tools?.length ? { tools: request.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } })) } : {}),
      ...(this._options.keepAlive ? { keep_alive: this._options.keepAlive } : {}),
      options: {
        temperature: request.temperature ?? this._options.temperature ?? 0.1,
        ...(this._options.numCtx ? { num_ctx: this._options.numCtx } : {}),
        ...(this._options.maxReplyTokens ? { num_predict: this._options.maxReplyTokens } : {}),
      },
    };

    let res: Response;
    try {
      res = await this._fetch(`${this._baseUrl}/api/chat`, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify(body),
        redirect: "error",
        signal: AbortSignal.timeout(request.timeoutMs ?? this._options.timeoutMs),
      });
    } catch (e) {
      throw isTimeout(e) ? new LlmError("timeout", "The model took too long to answer.") : new LlmError("unavailable", "The model server could not be reached.");
    }

    let json: unknown;
    try {
      json = await res.json();
    } catch (e) {
      if (isTimeout(e)) throw new LlmError("timeout", "The model took too long to answer.");
      throw new LlmError("bad_response", "The model server sent an unreadable answer.");
    }
    // 404 here means the model is not pulled; any other failure is the server's.
    if (!res.ok) throw new LlmError(res.status === 404 ? "unavailable" : "bad_response", `The model server answered ${res.status}.`);

    const parsed = chatSchema.safeParse(json);
    if (!parsed.success) throw new LlmError("bad_response", "The model server sent an unexpected answer.");
    const { message, model, done_reason, prompt_eval_count, eval_count, total_duration } = parsed.data;
    const toolCalls: LlmToolCall[] = (message.tool_calls ?? []).map((c) => ({ name: c.function.name, arguments: parseArguments(c.function.arguments) }));
    return {
      content: message.content,
      toolCalls,
      model,
      ...(done_reason ? { doneReason: done_reason } : {}),
      truncated: done_reason === "length",
      usage: {
        ...(prompt_eval_count !== undefined ? { promptTokens: prompt_eval_count } : {}),
        ...(eval_count !== undefined ? { replyTokens: eval_count } : {}),
        ...(total_duration !== undefined ? { totalMs: Math.round(total_duration / 1e6) } : {}),
      },
    };
  }

  async health(timeoutMs: number): Promise<LlmHealth> {
    const down: LlmHealth = { reachable: false, modelAvailable: false, model: this.model };
    try {
      const res = await this._fetch(`${this._baseUrl}/api/tags`, { headers: { accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) return down;
      const tags = tagsSchema.safeParse(await res.json());
      if (!tags.success) return down;
      const modelAvailable = tags.data.models.some((m) => sameModel(m.name, this.model) || (m.model !== undefined && sameModel(m.model, this.model)));
      return { reachable: true, modelAvailable, model: this.model };
    } catch {
      return down;
    }
  }
}
