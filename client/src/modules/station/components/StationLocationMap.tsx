import { Map as MapLibreMap, Marker, NavigationControl, type StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import { toLngLat } from "../../../lib/map/geo";
import "../../../lib/map/workerSetup";
import { useResolvedTheme } from "../../../lib/map/useResolvedTheme";
import { buildStyle } from "../../../lib/map/mapStyle.service";
import type { LatLng } from "../../../lib/map/map.types";

const BLANK_STYLE: StyleSpecification = { version: 8, sources: {}, layers: [] };
const VIEW_ZOOM = 16;

interface Props {
  /** The station's position, [lat, lng]. Shown as a fixed pin. */
  position: LatLng;
  label: string;
}

/** A read-only map centred on one station. Used on the admin review detail page. */
export default function StationLocationMap({ position, label }: Props) {
  const theme = useResolvedTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const [styleFailed, setStyleFailed] = useState(false);

  // The position the map opens on. Read once: the page shows one station at a time.
  const [start] = useState(position);

  // Create the map once, centred on the station.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const map = new MapLibreMap({
      container,
      style: BLANK_STYLE,
      center: toLngLat(start),
      zoom: VIEW_ZOOM,
      attributionControl: false,
      canvasContextAttributes: { antialias: true },
    });
    map.addControl(new NavigationControl({ showCompass: false }), "top-right");
    new Marker({ color: "#2f6b4f" }).setLngLat(toLngLat(start)).addTo(map);
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [start]);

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
