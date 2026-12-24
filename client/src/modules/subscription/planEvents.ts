/** Sent on `window` when the owner's plan was bought, renewed or cancelled here, so the menu can look again at once. */
const PLAN_CHANGED_EVENT = "evspot:plan-changed";

export function onPlanChanged(listener: () => void): () => void {
  window.addEventListener(PLAN_CHANGED_EVENT, listener);
  return () => window.removeEventListener(PLAN_CHANGED_EVENT, listener);
}

export function announcePlanChanged(): void {
  window.dispatchEvent(new Event(PLAN_CHANGED_EVENT));
}
