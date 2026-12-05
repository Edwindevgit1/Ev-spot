import { useEffect, useState } from "react";
import { fetchDrivingRoute } from "../services/route.service";
import type { DrivingRoute, LatLng } from "../types/map.types";

type Result = { key: string; route: DrivingRoute | null; error: string | null };

/** Route from `origin` to `destination` through OSRM. Re-fetches when the destination changes or the user moves ~100 m. */
export function useDrivingRoute(origin: LatLng | null, destination: LatLng | null) {
  const [result, setResult] = useState<Result | null>(null);

  // Rounded to ~100 m so GPS jitter does not hammer the routing server.
  const key = origin && destination ? `${origin[0].toFixed(3)},${origin[1].toFixed(3)}>${destination.join(",")}` : null;

  useEffect(() => {
    if (!origin || !destination || !key) return;
    const ctrl = new AbortController();
    fetchDrivingRoute(origin, destination, ctrl.signal)
      .then((route) => setResult({ key, route, error: null }))
      .catch((e: unknown) => {
        if (!ctrl.signal.aborted) setResult({ key, route: null, error: e instanceof Error ? e.message : "Could not get a route" });
      });
    return () => ctrl.abort();
    // `key` is the stable stand-in for origin/destination.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // A result only counts while it matches the current trip, so clearing the destination needs no state reset.
  const current = result && result.key === key ? result : null;
  return { route: current?.route ?? null, error: current?.error ?? null, loading: key !== null && current === null };
}
