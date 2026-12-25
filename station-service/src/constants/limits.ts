import type { RateLimitRule } from "../rate-limit/rate-limit.service";

const MINUTE_MS = 60_000;
const QUARTER_HOUR_MS = 15 * MINUTE_MS;

export const STATION_CREATES: RateLimitRule = { name: "station-create", limit: 30, windowMs: QUARTER_HOUR_MS };
export const STATION_UPDATES: RateLimitRule = { name: "station-update", limit: 60, windowMs: QUARTER_HOUR_MS };
export const STATION_DELETES: RateLimitRule = { name: "station-delete", limit: 30, windowMs: QUARTER_HOUR_MS };
export const STATION_RESUBMITS: RateLimitRule = { name: "station-resubmit", limit: 30, windowMs: QUARTER_HOUR_MS };
export const STATION_REVIEWS: RateLimitRule = { name: "station-review", limit: 60, windowMs: QUARTER_HOUR_MS };
export const STATION_BLOCKS: RateLimitRule = { name: "station-block", limit: 60, windowMs: QUARTER_HOUR_MS };
export const STATION_UNBLOCKS: RateLimitRule = { name: "station-unblock", limit: 60, windowMs: QUARTER_HOUR_MS };
export const FAVORITE_ADDS: RateLimitRule = { name: "favorite-add", limit: 60, windowMs: QUARTER_HOUR_MS };
export const FAVORITE_REMOVES: RateLimitRule = { name: "favorite-remove", limit: 60, windowMs: QUARTER_HOUR_MS };
export const MAP_STATIONS: RateLimitRule = { name: "map-stations", limit: 120, windowMs: MINUTE_MS };
export const MAP_ROUTES: RateLimitRule = { name: "map-route", limit: 60, windowMs: MINUTE_MS };
/** Runs on each "find chargers" tap, so it is capped. */
export const NEARBY_SEARCHES: RateLimitRule = { name: "car-nearby", limit: 60, windowMs: MINUTE_MS };
