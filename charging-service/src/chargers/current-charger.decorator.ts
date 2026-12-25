import { createParamDecorator, type ExecutionContext } from "@nestjs/common";
import type { RequestWithCharger } from "../utils/types/request-with-charger.type";
import type { ChargerIdentity } from "./domain/charger";

/** Which charger is reporting. Only behind ChargerGuard. */
export const CurrentCharger = createParamDecorator((_data: unknown, context: ExecutionContext): ChargerIdentity => context.switchToHttp().getRequest<RequestWithCharger>().charger!);
