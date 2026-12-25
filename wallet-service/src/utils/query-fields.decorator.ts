import { createParamDecorator, type ExecutionContext } from "@nestjs/common";
import type { Request } from "express";

/**
 * The query string as one object, for a DTO. As `@Query()`, but of a field that is given twice the last one counts, which
 * the lists that filter and page have always done.
 */
export const QueryFields = createParamDecorator((_data: unknown, context: ExecutionContext): Record<string, string> => {
  const { originalUrl } = context.switchToHttp().getRequest<Request>();
  return Object.fromEntries(new URLSearchParams(originalUrl.split("?").slice(1).join("?")));
});
