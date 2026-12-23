import type { TravelMode } from "../../../lib/map/map.types";

/** Google Map Tiles API: one session token per page load, then tiles are fetched with it. */
export async function createGoogleTileSession(apiKey: string, signal?: AbortSignal): Promise<string> {
  const res = await fetch(`https://tile.googleapis.com/v1/createSession?key=${encodeURIComponent(apiKey)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mapType: "roadmap", language: "en-US", region: "IN" }),
    signal,
  });
  if (!res.ok) throw new Error("Google Maps session failed");
  return ((await res.json()) as { session: string }).session;
}

export const googleTileUrl = (apiKey: string, session: string) => `https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=${session}&key=${encodeURIComponent(apiKey)}`;

/** Deep link that opens the same trip in the Google Maps app or site. Needs no key. */
export const googleMapsDirectionsUrl = (from: [number, number], to: [number, number], mode: TravelMode = "driving") =>
  `https://www.google.com/maps/dir/?api=1&origin=${from[0]},${from[1]}&destination=${to[0]},${to[1]}&travelmode=${mode}`;

/** Driving directions in Google Maps to a point. Without a start, Google Maps uses the device's own location. */
export const googleMapsDirectionsToUrl = (to: [number, number], from?: [number, number] | null) =>
  `https://www.google.com/maps/dir/?api=1${from ? `&origin=${from[0]},${from[1]}` : ""}&destination=${to[0]},${to[1]}&travelmode=driving`;
