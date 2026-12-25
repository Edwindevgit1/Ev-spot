import { type CanActivate, type ExecutionContext, HttpStatus, Injectable } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { ERROR_CODES } from "../constants/error-codes";
import { AUTH_MESSAGES } from "../constants/messages";
import { AppError } from "../utils/app-error";
import type { RequestWithUser } from "../utils/types/request-with-user.type";
import { ROLES_KEY } from "./roles.decorator";
import type { Role } from "./roles.enum";

/** Use after AuthGuard. 403 when the signed-in account has none of the roles. */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES_KEY, [context.getHandler(), context.getClass()]);
    if (!roles?.length) return true;
    const role = context.switchToHttp().getRequest<RequestWithUser>().user?.role;
    if (!role || !roles.includes(role)) throw new AppError(AUTH_MESSAGES.ACCESS_DENIED, HttpStatus.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    return true;
  }
}
