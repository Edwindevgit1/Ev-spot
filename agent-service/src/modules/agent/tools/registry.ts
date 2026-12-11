import { z } from "zod";
import type { ILogger } from "../../../shared/utils/logger.js";
import { EvSpotApiError, EvSpotUnavailableError } from "../../evspot/errors.js";
import type { LlmToolDefinition } from "../../llm/interfaces/ILlmProvider.js";
import { type AgentTool, fail, type ToolContext, type ToolResult } from "./types.js";

/**
 * The explicit allowlist of tools, and the only way to run one. Every call is checked before anything happens: the
 * name must be a registered tool and the arguments must pass its strict schema. Failures come back as results the
 * agent can explain, never as exceptions.
 */
export class ToolRegistry {
  private _tools = new Map<string, AgentTool>();

  constructor(
    tools: AgentTool[],
    private _logger: ILogger,
  ) {
    for (const t of tools) {
      if (this._tools.has(t.name)) throw new Error(`Duplicate tool name: ${t.name}`);
      this._tools.set(t.name, t);
    }
  }

  names(): string[] {
    return [...this._tools.keys()];
  }

  /** The tools as the model sees them: name, description and a JSON Schema generated from the same Zod schema that validates. */
  definitions(): LlmToolDefinition[] {
    return [...this._tools.values()].map((t) => {
      const { $schema: _ignored, ...parameters } = z.toJSONSchema(t.args, { io: "input" }) as Record<string, unknown>;
      return { name: t.name, description: t.description, parameters };
    });
  }

  async execute(name: unknown, rawArgs: unknown, ctx: ToolContext): Promise<ToolResult> {
    const tool = typeof name === "string" ? this._tools.get(name) : undefined;
    if (!tool) return fail("UNKNOWN_TOOL", "That tool does not exist.", { available: this.names() });

    let input: unknown = rawArgs ?? {};
    if (typeof input === "string") {
      try {
        input = input.trim() === "" ? {} : JSON.parse(input);
      } catch {
        return fail("INVALID_ARGUMENTS", "The arguments are not valid JSON.");
      }
    }
    const parsed = tool.args.safeParse(input);
    if (!parsed.success) {
      return fail("INVALID_ARGUMENTS", "The arguments do not match the tool.", { issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) });
    }

    try {
      return await tool.run(parsed.data, ctx);
    } catch (e) {
      return this.toFailure(tool.name, e, ctx.requestId);
    }
  }

  /** The EV Spot server's refusals keep its own code and message, which are written for drivers. */
  private toFailure(tool: string, e: unknown, requestId?: string): ToolResult {
    if (e instanceof EvSpotApiError) {
      if (e.status === 401) return fail("SESSION_EXPIRED", "Your session has expired. Please sign in again.");
      if (e.status === 404) return fail("NOT_FOUND", e.message, { evspotCode: e.code });
      if (e.status === 429) return fail("RATE_LIMITED", e.message);
      return fail("REJECTED_BY_EVSPOT", e.message, { status: e.status, evspotCode: e.code });
    }
    if (e instanceof EvSpotUnavailableError) {
      this._logger.warn("EV Spot unavailable during a tool call", { tool, reason: e.reason, requestId });
      return fail("EVSPOT_UNAVAILABLE", "EV Spot is not reachable right now. Please try again shortly.");
    }
    this._logger.error("Tool failed unexpectedly", { tool, err: e, requestId });
    return fail("INTERNAL", "Something went wrong. Please try again.");
  }
}
