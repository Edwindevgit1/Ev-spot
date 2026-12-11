import { createHash, timingSafeEqual } from "node:crypto";
import type { RequestHandler } from "express";
import { ERROR_CODES } from "../constants/errorCodes.js";
import { AUTH_MESSAGES } from "../constants/messages.js";
import { StatusCode } from "../constants/statusCode.js";
import { AppError } from "../errors/AppError.js";

/** Header the agent service (agent-service/) sends on every call it makes to this server. */
export const AGENT_KEY_HEADER = "x-evspot-agent-key";

/** Constant-time comparison that does not reveal the key's length either. */
const sameKey = (presented: string, expected: string): boolean => timingSafeEqual(createHash("sha256").update(presented).digest(), createHash("sha256").update(expected).digest());

/**
 * Recognises calls from the agent service. They carry the driver's own session (checked by `authenticate` as usual) and
 * the shared agent key. A valid key only sets req.viaAgent, so those calls are rate-limited per verified driver instead
 * of all drivers sharing the agent's one address. It grants no permission and skips no check.
 *
 * No header: an ordinary request, unchanged. A wrong key: refused, so the header cannot be probed or spoofed.
 */
export const agentServiceIdentity =
  (expectedKey: string | undefined): RequestHandler =>
  (req, _res, next) => {
    const presented = req.get(AGENT_KEY_HEADER);
    if (presented === undefined) return next();
    if (!expectedKey || !sameKey(presented, expectedKey)) {
      return next(new AppError(AUTH_MESSAGES.AGENT_KEY_INVALID, StatusCode.UNAUTHORIZED, ERROR_CODES.AGENT_KEY_INVALID));
    }
    req.viaAgent = true;
    next();
  };
