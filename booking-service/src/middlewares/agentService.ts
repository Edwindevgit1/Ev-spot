import { createHash, timingSafeEqual } from "node:crypto";
import { ERROR_CODES } from "@/shared/constants/errorCodes";
import { AUTH_MESSAGES } from "@/shared/constants/messages";
import { AGENT_KEY_HEADER } from "@/shared/constants/routes";
import { StatusCode } from "@/shared/constants/statusCode";
import { AppError } from "@/shared/errors/AppError";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";

const digest = (value: string): Buffer => createHash("sha256").update(value).digest();

/**
 * Recognises calls from the agent service. They carry the driver's own session (checked as usual) and the shared agent
 * key. A valid key only marks the request, so those calls are rate-limited per driver. It grants no permission and skips
 * no check. No header: an ordinary request. A wrong key: refused, so the header cannot be probed or spoofed.
 */
export function identifyAgent(req: IHttpRequest, expectedKey: string | undefined): void {
  const presented = req.headers.get(AGENT_KEY_HEADER);
  if (presented === null) return;
  if (!expectedKey || !timingSafeEqual(digest(presented), digest(expectedKey))) throw new AppError(AUTH_MESSAGES.AGENT_KEY_INVALID, StatusCode.UNAUTHORIZED, ERROR_CODES.AGENT_KEY_INVALID);
  req.viaAgent = true;
}
