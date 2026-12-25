import { createParamDecorator, type ExecutionContext } from "@nestjs/common";
import type { RequestWithUser } from "../utils/types/request-with-user.type";
import type { JwtPayload } from "./types/jwt-payload.type";

/** Who is signed in. Only behind AuthGuard. */
export const CurrentUser = createParamDecorator((_data: unknown, context: ExecutionContext): JwtPayload => context.switchToHttp().getRequest<RequestWithUser>().user!);
