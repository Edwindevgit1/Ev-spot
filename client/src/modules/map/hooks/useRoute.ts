import { useEffect, useState } from "react";
import { fetchRoute } from "../services/route.service";
import type { DrivingRoute, LatLng, TravelMode } from "../../../lib/map/map.types";

type Result = { key: string; route: DrivingRoute | null; error: string | null };

/** Route from `origin` to `destination` by the chosen mode, through OSRM. Re-fetches when the destination, mode or the user (~100 m) changes. */
export function useRoute(origin: LatLng | null, destination: LatLng | null, mode: TravelMode) {
  const [result, setResult] = useState<Result | null>(null);

  // Rounded to ~100 m so GPS jitter does not hammer the routing server.
  const key = origin && destination ? `${origin[0].toFixed(3)},${origin[1].toFixed(3)}>${destination.join(",")}|${mode}` : null;

  useEffect(() => {
    if (!origin || !destination || !key) return;
    const ctrl = new AbortController();
    fetchRoute(origin, destination, mode, ctrl.signal)
      .then((route) => setResult({ key, route, error: null }))
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted) setResult({ key, route: null, error: e instanceof Error ? e.message : "Could not get a route" });
      });
    return () => ctrl.abort();
    // `key` is the stable stand-in for origin, destination and mode.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // A result only counts while it matches the current trip, so clearing the destination needs no state reset.
  const current = result && result.key === key ? result : null;
  return { route: current?.route ?? null, error: current?.error ?? null, loading: key !== null && current === null };
}
