import { applyDecorators, type CanActivate, type ExecutionContext, HttpStatus, Injectable, UseGuards } from "@nestjs/common";
import { ERROR_CODES } from "../constants/error-codes";
import { AUTH_MESSAGES } from "../constants/messages";
import { UserRepository } from "../users/infrastructure/persistence/user.repository";
import { AppError } from "../utils/app-error";
import type { RequestWithUser } from "../utils/types/request-with-user.type";

/** Use after RolesGuard with the admin role. 403 unless the account is a super admin right now. */
@Injectable()
export class SuperAdminGuard implements CanActivate {
  constructor(private readonly userRepository: UserRepository) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const { user } = context.switchToHttp().getRequest<RequestWithUser>();
    const account = user ? await this.userRepository.findById(user.userId) : null;
    if (!account || account.role !== "admin" || !account.superAdmin) throw new AppError(AUTH_MESSAGES.ACCESS_DENIED, HttpStatus.FORBIDDEN, ERROR_CODES.FORBIDDEN);
    return true;
  }
}

/** Super admins only. Stands above `@UseGuards(AuthGuard, RolesGuard)`, and below `@RateLimit()`: decorators work from the bottom up. */
export const SuperAdmin = (): MethodDecorator & ClassDecorator => applyDecorators(UseGuards(SuperAdminGuard));
