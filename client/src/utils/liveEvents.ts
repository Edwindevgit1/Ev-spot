/** Sent on `window` each time the live stream says a notice was stored for the signed-in person. */
export const LIVE_NOTIFICATION_EVENT = "evspot:notification";

export interface LiveNotification {
  title: string;
  createdAt: string;
}

/** Calls `listener` on each live notice. Returns the function that stops it. Lists and badges use it to reload at once. */
export function onLiveNotification(listener: (notice: LiveNotification) => void): () => void {
  const handler = (e: Event) => listener((e as CustomEvent<LiveNotification>).detail);
  window.addEventListener(LIVE_NOTIFICATION_EVENT, handler);
  return () => window.removeEventListener(LIVE_NOTIFICATION_EVENT, handler);
}

export function announceLiveNotification(notice: LiveNotification): void {
  window.dispatchEvent(new CustomEvent(LIVE_NOTIFICATION_EVENT, { detail: notice }));
}
