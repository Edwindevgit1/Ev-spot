/*
 * Which conversation this tab has open, so a reload or a return to the map shows it again. Only its id, kept for the tab.
 * Logging out forgets it, so the next sign-in starts with a new chat (the earlier ones stay in the history).
 */
const KEY = "evspot.agent.openChat";

export function rememberOpenChat(conversationId: string | null): void {
  try {
    if (conversationId) sessionStorage.setItem(KEY, conversationId);
    else sessionStorage.removeItem(KEY);
  } catch {
    // Storage blocked: every return starts with a new chat.
  }
}

export function openChat(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}
