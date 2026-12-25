import { createHash, timingSafeEqual } from "node:crypto";
import { type CanActivate, type ExecutionContext, HttpStatus, Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { AllConfigType } from "../config/config.type";
import { ERROR_CODES } from "../constants/error-codes";
import { AUTH_MESSAGES } from "../constants/messages";
import { AGENT_KEY_HEADER } from "../constants/routes";
import { AppError } from "../utils/app-error";
import type { RequestWithUser } from "../utils/types/request-with-user.type";

const digest = (value: string): Buffer => createHash("sha256").update(value).digest();

/**
 * Recognises calls from the agent service, on every address and before any other guard. They carry the driver's own session
 * (checked as usual) and the shared agent key. A valid key only marks the request, so those calls are rate-limited per
 * driver. It grants no permission and skips no check. No header: an ordinary request. A wrong key: refused, so the header
 * cannot be probed or spoofed.
 */
@Injectable()
export class AgentGuard implements CanActivate {
  constructor(private readonly configService: ConfigService<AllConfigType>) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<RequestWithUser>();
    const presented = request.headers[AGENT_KEY_HEADER];
    if (presented === undefined) return true;
    const expected = this.configService.get("agent.serviceKey", { infer: true });
    if (!expected || !timingSafeEqual(digest(String(presented)), digest(expected))) throw new AppError(AUTH_MESSAGES.AGENT_KEY_INVALID, HttpStatus.UNAUTHORIZED, ERROR_CODES.AGENT_KEY_INVALID);
    request.viaAgent = true;
    return true;
  }
}
