/*
 * The app's settings, all public: NEXT_PUBLIC_ values are compiled into the JavaScript that every visitor downloads, so no
 * secret and no service address may ever be one. Written out in full, because Next.js replaces each name at build time.
 */

/** "" (the default) when the gateway answers on the app's own address, under /api. Otherwise the gateway's own origin. */
const GATEWAY_ORIGIN = (process.env.NEXT_PUBLIC_API_GATEWAY_URL ?? "").trim().replace(/\/+$/, "");

/** The one address of every backend call: the API gateway, which knows the services. The app does not. */
export const API_BASE_URL = `${GATEWAY_ORIGIN}/api`;

/** The OAuth client ID. Undefined when Google sign-in is not set up. */
export const GOOGLE_CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || undefined;

/** Optional. Enables the Google basemap through the Map Tiles API. Restrict the key by HTTP referrer. */
export const GOOGLE_MAPS_API_KEY = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY || undefined;
