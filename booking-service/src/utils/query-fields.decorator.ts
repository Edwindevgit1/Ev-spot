import { createParamDecorator, type ExecutionContext } from "@nestjs/common";
import type { Request } from "express";

/**
 * The query string as one object, for a DTO. As `@Query()`, but a field that is given twice is a list, which the rules of
 * a DTO refuse: which of the two was meant is not guessed.
 */
export const QueryFields = createParamDecorator((_data: unknown, context: ExecutionContext): Record<string, string | string[]> => {
  const { originalUrl } = context.switchToHttp().getRequest<Request>();
  const query = new URLSearchParams(originalUrl.split("?").slice(1).join("?"));
  const fields: Record<string, string | string[]> = {};
  for (const name of new Set(query.keys())) {
    const values = query.getAll(name);
    fields[name] = values.length === 1 ? values[0]! : values;
  }
  return fields;
});
