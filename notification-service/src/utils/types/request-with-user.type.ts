import type { Request } from "express";
import type { JwtPayload } from "../../auth/types/jwt-payload.type";

/** `user` is set by AuthGuard, `viaAgent` by AgentGuard in the services the assistant calls. */
export type RequestWithUser = Request & { user?: JwtPayload; viaAgent?: boolean };
