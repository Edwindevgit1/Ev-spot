import axios from "axios";
import { notify } from "../lib/notify";
import { AUTH_MESSAGES } from "../constants/messages";
import type { ApiEnvelope } from "../types/auth.types";

export interface ParsedApiError {
  message: string;
  status?: number;
  /** Stable machine-readable code, e.g. EMAIL_TAKEN, INVALID_CREDENTIALS, VALIDATION, RATE_LIMITED. */
  code?: string;
  /** Field name to message, for validation errors. */
  errors?: Record<string, string>;
}

/** Errors that already showed a toast (set by the API layer), so pages don't show it twice. */
const alreadyShown = new WeakSet<object>();

export const markShown = (error: unknown): void => {
  if (error && typeof error === "object") alreadyShown.add(error);
};

export const wasShown = (error: unknown): boolean => !!error && typeof error === "object" && alreadyShown.has(error);

/** Turns anything a service call can throw into one shape the pages can show. */
export function parseApiError(error: unknown, fallback: string = AUTH_MESSAGES.GENERIC): ParsedApiError {
  if (axios.isAxiosError(error)) {
    if (!error.response) return { message: AUTH_MESSAGES.NETWORK };
    const body = error.response.data as Partial<ApiEnvelope<unknown>> | undefined;
    return { message: body?.message ?? fallback, status: error.response.status, code: body?.code, errors: body?.errors };
  }
  return { message: error instanceof Error ? error.message : fallback };
}

/** Shows an error as a toast, unless the API layer already did. Use in every page's catch block. */
export function notifyError(error: unknown, fallback: string = AUTH_MESSAGES.GENERIC): ParsedApiError {
  const parsed = parseApiError(error, fallback);
  if (!wasShown(error)) notify.error(parsed.message);
  return parsed;
}

/** The server could not answer (down, restarting or busy). That says nothing about whether the person is signed in. */
export function isServerUnavailable(error: unknown): boolean {
  if (!axios.isAxiosError(error) || axios.isCancel(error)) return false;
  const status = error.response?.status;
  return status === undefined || status >= 500 || status === 429;
}
