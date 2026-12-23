import { useEffect, useRef, useState } from "react";
import { containsBounds, padBounds } from "../../../lib/map/geo";
import { fetchStations } from "../services/stations.service";
import type { MapBounds, Station, StationsStatus, Viewport } from "../../../lib/map/map.types";

const DEBOUNCE_MS = 350;
const PAD = 0.5;

/**
 * Charging stations for the part of the world on screen. Fetches a padded box so small pans cost nothing,
 * and only asks again once the view leaves the last box that was loaded.
 */
export function useStations(viewport: Viewport | null) {
  const [stations, setStations] = useState<Station[]>([]);
  const [status, setStatus] = useState<StationsStatus>("idle");
  const loaded = useRef<MapBounds | null>(null);

  useEffect(() => {
    if (!viewport) return;
    if (loaded.current && containsBounds(loaded.current, viewport.bounds)) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      const box = padBounds(viewport.bounds, PAD);
      setStatus("loading");
      fetchStations(box, ctrl.signal)
        .then((list) => {
          loaded.current = box;
          setStations(list);
          setStatus("ready");
        })
        .catch(() => {
          if (!ctrl.signal.aborted) setStatus("unavailable");
        });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [viewport]);

  return { stations, status };
}
