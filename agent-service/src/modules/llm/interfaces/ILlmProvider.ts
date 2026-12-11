/*
 * The agent's view of a language model. The agent's logic depends only on this interface, so another provider can be
 * added later as a new class here, without changing the agent.
 */

export type LlmRole = "system" | "user" | "assistant" | "tool";

/** A tool call the model asked for. Only a request: the agent validates and decides whether to run it. */
export interface LlmToolCall {
  name: string;
  /** As the model produced them. Untrusted: always validated against the tool's schema before use. */
  arguments: unknown;
}

export interface LlmMessage {
  role: LlmRole;
  content: string;
  /** Assistant turns: the tool calls the model made. */
  toolCalls?: LlmToolCall[];
  /** Tool turns: which tool produced this result. */
  toolName?: string;
}

/** A tool the model may ask for, described with a JSON Schema for its arguments. */
export interface LlmToolDefinition {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface LlmChatRequest {
  messages: LlmMessage[];
  tools?: LlmToolDefinition[];
  /** Low by default: the agent wants consistent tool choices, not creative ones. */
  temperature?: number;
  timeoutMs?: number;
}

export interface LlmUsage {
  /** Tokens the model read (prompt) and wrote (reply), as the provider reports them. */
  promptTokens?: number;
  replyTokens?: number;
  /** Time the provider spent on the request, in ms. */
  totalMs?: number;
}

export interface LlmChatResponse {
  content: string;
  toolCalls: LlmToolCall[];
  model: string;
  doneReason?: string;
  /** True when the reply stopped at the length limit. Its text is incomplete and must not be shown as an answer. */
  truncated: boolean;
  usage: LlmUsage;
}

export interface LlmHealth {
  /** The provider answered. */
  reachable: boolean;
  /** The configured model is installed and can be used. */
  modelAvailable: boolean;
  model: string;
}

export type LlmErrorKind = "unavailable" | "timeout" | "bad_response";

/** The model could not be used for this turn. The agent answers with a clear "assistant unavailable" message. */
export class LlmError extends Error {
  constructor(
    readonly kind: LlmErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "LlmError";
  }
}

export interface ILlmProvider {
  readonly provider: string;
  readonly model: string;
  /** One non-streaming chat turn. Throws LlmError. */
  chat(request: LlmChatRequest): Promise<LlmChatResponse>;
  /** Never throws: reports whether the provider and the model can be used. */
  health(timeoutMs: number): Promise<LlmHealth>;
}
