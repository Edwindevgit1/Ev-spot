import { ZodError, type ZodType } from "zod";
import { ERROR_CODES } from "@/shared/constants/errorCodes";
import { COMMON_MESSAGES } from "@/shared/constants/messages";
import { StatusCode } from "@/shared/constants/statusCode";
import { AppError } from "@/shared/errors/AppError";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";
import { queryObject } from "@/utils/queryObject";

/** Validates { body, query, params } against a Zod schema, then replaces the body with the parsed value (trimmed, defaults filled in). */
export async function validateRequest(req: IHttpRequest, schema: ZodType): Promise<void> {
  try {
    const parsed = (await schema.parseAsync({ body: req.body, query: queryObject(req.query), params: req.params })) as { body?: unknown };
    if (parsed.body !== undefined) req.body = parsed.body;
  } catch (error) {
    if (!(error instanceof ZodError)) throw error;
    const fields: Record<string, string> = {};
    for (const issue of error.issues) {
      // path is ["body", "<field>", ...]. Keep the first message per field.
      fields[String(issue.path[1] ?? issue.path[0] ?? "form")] ??= issue.message;
    }
    throw new AppError(COMMON_MESSAGES.VALIDATION_FAILED, StatusCode.BAD_REQUEST, ERROR_CODES.VALIDATION, fields);
  }
}
