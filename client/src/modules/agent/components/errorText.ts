import type { AgentError } from "../hooks/agentErrors";

/**
 * When the shared client has already shown the error as a toast (network failures and 5xx answers), the toast carries the
 * full text. The inline notice then says only a short label, so the same sentence is not on screen twice, and still tells
 * the driver what state this message or panel is in (and gives the actions).
 */
const SHORT_LABEL: Partial<Record<AgentError["kind"], string>> = {
  network: "Connection problem.",
  unavailable: "The assistant is unavailable.",
  server: "Something went wrong.",
};

export const errorText = (error: AgentError): string => (error.toastShown ? (SHORT_LABEL[error.kind] ?? "Something went wrong.") : error.message);
