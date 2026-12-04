import type { ZodError } from "zod";

/** One message per field: the first problem found for each field. Keys are the form's field names. */
export const firstFieldErrors = (error: ZodError): Record<string, string> => {
  const errors: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "form");
    errors[key] ??= issue.message;
  }
  return errors;
};
