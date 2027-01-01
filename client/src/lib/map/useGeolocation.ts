import { useCallback, useEffect, useState } from "react";
import type { GeoStatus, UserPosition } from "./map.types";

/** Live position from the browser Geolocation API. Asks permission on mount; `locate` re-centres on demand. */
export function useGeolocation() {
  const supported = typeof navigator !== "undefined" && "geolocation" in navigator;
  const [status, setStatus] = useState<GeoStatus>(supported ? "locating" : "unsupported");
  const [current, setCurrent] = useState<UserPosition | null>(null);
  /** Bumps on every `locate()` call so the map knows to fly back to the user. */
  const [locateTick, setLocateTick] = useState(0);

  useEffect(() => {
    if (!supported) return;
    const id = navigator.geolocation.watchPosition(
      (p) => {
        setCurrent({ position: [p.coords.latitude, p.coords.longitude], accuracy: p.coords.accuracy });
        setStatus("ready");
      },
      (err) => {
        const denied = err.code === err.PERMISSION_DENIED;
        // Access was turned off: the last position must not go on being used or shown.
        if (denied) setCurrent(null);
        setStatus(denied ? "denied" : "unavailable");
      },
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 20_000 },
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [supported]);

  const locate = useCallback(() => setLocateTick((t) => t + 1), []);
  return { status, current, locate, locateTick };
}
