import { ZodError, type ZodType } from "zod";
import { ERROR_CODES } from "@/constants/errorCodes";
import { COMMON_MESSAGES } from "@/constants/messages";
import { StatusCode } from "@/constants/statusCode";
import { AppError } from "@/errors/AppError";
import type { IHttpRequest } from "@/interfaces/common/IHttpRequest";

/** Validates { body } against a Zod schema, then replaces the body with the parsed value (trimmed, lowercased, defaults filled in). */
export async function validateRequest(req: IHttpRequest, schema: ZodType): Promise<void> {
  try {
    req.body = ((await schema.parseAsync({ body: req.body })) as { body?: unknown }).body;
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
