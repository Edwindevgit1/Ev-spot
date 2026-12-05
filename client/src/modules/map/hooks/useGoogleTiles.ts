import { useEffect, useState } from "react";
import { GOOGLE_MAPS_API_KEY } from "../config/map.config";
import { createGoogleTileSession, googleTileUrl } from "../services/googleTiles.service";

/** Tile URL for the Google basemap, once `enabled` and a session exists. Null while loading, on failure, or with no API key. */
export function useGoogleTiles(enabled: boolean) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const apiKey = GOOGLE_MAPS_API_KEY;
    if (!enabled || !apiKey || url) return;
    const ctrl = new AbortController();
    createGoogleTileSession(apiKey, ctrl.signal)
      .then((s) => setUrl(googleTileUrl(apiKey, s)))
      .catch(() => !ctrl.signal.aborted && setFailed(true));
    return () => ctrl.abort();
  }, [enabled, url]);

  return { url, failed };
}
