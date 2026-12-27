import { LngLatBounds, Map as MapLibreMap, Marker, NavigationControl, type StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import { toLngLat } from "../../../lib/map/geo";
import "../../../lib/map/workerSetup";
import { handleMapWarnings } from "../../../lib/map/mapWarnings";
import { useResolvedTheme } from "../../../lib/map/useResolvedTheme";
import { buildStyle } from "../../../lib/map/mapStyle.service";
import type { LatLng } from "../../../lib/map/map.types";

const BLANK_STYLE: StyleSpecification = { version: 8, sources: {}, layers: [] };
const VIEW_ZOOM = 16;

interface Props {
  /** The station's position, [lat, lng]. Shown as a fixed pin. */
  position: LatLng;
  label: string;
  /** A second pin, for a position the owner asks to move to. The map then opens wide enough for both. */
  requested?: LatLng;
}

/** A read-only map of where a station is, and of where it would move to. Used by the admin review screens. */
export default function StationLocationMap({ position, label, requested }: Props) {
  const theme = useResolvedTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const [styleFailed, setStyleFailed] = useState(false);

  // The position the map opens on. Read once: the page shows one station at a time.
  const [start] = useState(position);
  const [target] = useState(requested);

  // Create the map once, centred on the station, or around both pins.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const map = new MapLibreMap({
      container,
      style: BLANK_STYLE,
      ...(target
        ? { bounds: new LngLatBounds().extend(toLngLat(start)).extend(toLngLat(target)), fitBoundsOptions: { padding: 56, maxZoom: VIEW_ZOOM } }
        : { center: toLngLat(start), zoom: VIEW_ZOOM }),
      renderWorldCopies: false, // one world only, however far apart the two pins are
      attributionControl: false,
      canvasContextAttributes: { antialias: true },
    });
    handleMapWarnings(map);
    map.addControl(new NavigationControl({ showCompass: false }), "top-right");
    // With two pins the current one is grey, so the requested one stands out.
    new Marker({ color: target ? "#6b7280" : "#2f6b4f" }).setLngLat(toLngLat(start)).addTo(map);
    if (target) new Marker({ color: "#2f6b4f" }).setLngLat(toLngLat(target)).addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [start, target]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    let cancelled = false;
    buildStyle({ theme, googleTileUrl: null })
      .then((style) => {
        if (!cancelled) {
          setStyleFailed(false);
          map.setStyle(style, { diff: false });
        }
      })
      .catch(() => !cancelled && setStyleFailed(true));
    return () => {
      cancelled = true;
    };
  }, [theme]);

  return (
    <div className="relative h-72 overflow-hidden rounded-2xl border border-line bg-surface-raised">
      <div ref={containerRef} className="size-full" role="region" aria-label={label} />
      {styleFailed && (
        <p role="alert" className="absolute inset-x-3 bottom-3 rounded-xl bg-surface/95 p-3 text-center text-xs text-ink-secondary">
          The map could not load. The coordinates are listed below.
        </p>
      )}
    </div>
  );
}
