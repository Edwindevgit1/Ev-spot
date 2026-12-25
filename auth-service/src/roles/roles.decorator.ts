import { SetMetadata } from "@nestjs/common";
import type { Role } from "./roles.enum";

export const ROLES_KEY = "evspot:roles";

/** Who may ask: a signed-in account that has this role right now. With AuthGuard and RolesGuard. */
export const Roles = (...roles: Role[]): MethodDecorator & ClassDecorator => SetMetadata(ROLES_KEY, roles);
