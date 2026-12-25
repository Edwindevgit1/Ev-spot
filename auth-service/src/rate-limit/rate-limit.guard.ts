import { applyDecorators, type CanActivate, type ExecutionContext, Injectable, SetMetadata, UseGuards } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Reflector } from "@nestjs/core";
import type { AllConfigType } from "../config/config.type";
import { clientAddress } from "../utils/http-request";
import type { RequestWithUser } from "../utils/types/request-with-user.type";
import { type RateLimitRule, RateLimitService } from "./rate-limit.service";

const RATE_LIMIT = "evspot:rate-limit";

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly rateLimitService: RateLimitService,
    private readonly configService: ConfigService<AllConfigType>,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const { environment, trustProxyHops } = this.configService.getOrThrow("app", { infer: true });
    const rule = this.reflector.get<RateLimitRule | undefined>(RATE_LIMIT, context.getHandler());
    // Off in tests, so ordinary tests can repeat requests freely.
    if (rule && environment !== "test") {
      const request = context.switchToHttp().getRequest<RequestWithUser>();
      // Every agent call comes from the agent's one address, so by address all drivers would share one limit.
      const client = request.viaAgent && request.user ? `agent-driver:${request.user.userId}` : clientAddress(request, trustProxyHops);
      this.rateLimitService.check(client, rule);
    }
    return true;
  }
}

/** Limits how often one client may ask. Counted after the controller's own guards: who is not let in does not count. */
export const RateLimit = (rule: RateLimitRule): MethodDecorator => applyDecorators(SetMetadata(RATE_LIMIT, rule), UseGuards(RateLimitGuard));
