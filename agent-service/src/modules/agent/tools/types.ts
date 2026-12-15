import type { z } from "zod";
import type { DriverSession } from "../../auth/session/DriverSession.js";

/**
 * Everything a tool may use besides its arguments. The driver and their credentials come from the verified session;
 * the car and location are the web app's hints (agentContext.ts). Tools never take any of these from the model.
 */
export interface ToolContext {
  driver: DriverSession;
  requestId?: string;
  selectedCarId?: string;
  location?: { lat: number; lng: number };
  /** Stations whose owner declined a booking the driver made in this conversation: "other station" searches leave them out. */
  declinedStationIds?: string[];
}

export type ToolErrorCode =
  | "UNKNOWN_TOOL"
  | "INVALID_ARGUMENTS"
  | "NO_VEHICLES"
  | "VEHICLE_SELECTION_REQUIRED"
  | "VEHICLE_NOT_FOUND"
  | "LOCATION_REQUIRED"
  | "NOT_FOUND"
  | "SESSION_EXPIRED"
  | "RATE_LIMITED"
  | "REJECTED_BY_EVSPOT"
  | "EVSPOT_UNAVAILABLE"
  | "TURN_TIMEOUT"
  | "INTERNAL";

export interface ToolError {
  code: ToolErrorCode;
  /** Safe to show the driver: written here, or the EV Spot server's own message. */
  message: string;
  details?: unknown;
}

export type ToolResult<T = unknown> = { ok: true; data: T } | { ok: false; error: ToolError };

export const ok = <T>(data: T): ToolResult<T> => ({ ok: true, data });
export const fail = (code: ToolErrorCode, message: string, details?: unknown): ToolResult<never> => ({ ok: false, error: { code, message, ...(details !== undefined ? { details } : {}) } });

/**
 * One tool the model may ask for. Its arguments are a strict Zod schema: only preferences and ids, never a user id,
 * a price, a distance or an availability claim. The model chooses; this code fetches and decides.
 */
export interface AgentTool {
  name: string;
  description: string;
  args: z.ZodType;
  run(args: unknown, ctx: ToolContext): Promise<ToolResult>;
}

export const defineTool = <S extends z.ZodType>(tool: { name: string; description: string; args: S; run(args: z.output<S>, ctx: ToolContext): Promise<ToolResult> }): AgentTool =>
  tool as unknown as AgentTool;
