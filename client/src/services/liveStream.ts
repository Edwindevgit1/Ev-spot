import { API_BASE_URL } from "../config/env";
import { getSessionKey } from "../utils/sessionRole";

/** A live stream's address. EventSource cannot set headers, so the session is named in the query. */
export function liveStreamUrl(route: string): string {
  const session = getSessionKey();
  return `${API_BASE_URL}${route}${session ? `?session=${encodeURIComponent(session)}` : ""}`;
}

/** Opens a live stream (Server-Sent Events) through the gateway, with the session cookies. */
export const openLiveStream = (route: string): EventSource => new EventSource(liveStreamUrl(route), { withCredentials: true });
