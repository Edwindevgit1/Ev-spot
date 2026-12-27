import { Map as MapLibreMap, Marker, NavigationControl, type StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import { DEFAULT_CENTER } from "../../../lib/map/map.config";
import { toLngLat } from "../../../lib/map/geo";
import "../../../lib/map/workerSetup";
import { handleMapWarnings } from "../../../lib/map/mapWarnings";
import { useResolvedTheme } from "../../../lib/map/useResolvedTheme";
import { buildStyle } from "../../../lib/map/mapStyle.service";
import type { LatLng } from "../../../lib/map/map.types";

/** Used until the real style arrives, so the map can exist straight away. */
const BLANK_STYLE: StyleSpecification = { version: 8, sources: {}, layers: [] };
const PICKED_ZOOM = 15;

interface Props {
  /** The pin, [lat, lng], or null while no valid position is set. */
  value: LatLng | null;
  /** Called when the owner taps the map or drags the pin. */
  onPick: (p: LatLng) => void;
}

/**
 * A small map where the owner places the station: tap the map, or drag the pin. Loaded only when the
 * station form opens, so the profile does not pay for the map library on every visit.
 */
export default function LocationPicker({ value, onPick }: Props) {
  const theme = useResolvedTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const onPickRef = useRef(onPick);
  /** The last point the owner placed themselves. A typed position elsewhere flies the map there; this one does not. */
  const lastPicked = useRef<LatLng | null>(null);
  const [styleFailed, setStyleFailed] = useState(false);

  useEffect(() => {
    onPickRef.current = onPick;
  }, [onPick]);

  // Create the map once.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const map = new MapLibreMap({
      container,
      style: BLANK_STYLE,
      center: toLngLat(DEFAULT_CENTER),
      zoom: 4,
      attributionControl: false,
      canvasContextAttributes: { antialias: true },
    });
    handleMapWarnings(map);
    map.addControl(new NavigationControl({ showCompass: false }), "top-right");
    map.on("click", (e) => {
      const p: LatLng = [e.lngLat.lat, e.lngLat.lng];
      lastPicked.current = p;
      onPickRef.current(p);
    });
    mapRef.current = map;
    return () => {
      markerRef.current?.remove();
      markerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Load the basemap for the current theme.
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

  // Keep the pin where the value says it is. Typed coordinates move the map to them.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!value) {
      markerRef.current?.remove();
      markerRef.current = null;
      return;
    }
    if (!markerRef.current) {
      const marker = new Marker({ draggable: true }).setLngLat(toLngLat(value)).addTo(map);
      marker.on("dragend", () => {
        const at = marker.getLngLat();
        const p: LatLng = [at.lat, at.lng];
        lastPicked.current = p;
        onPickRef.current(p);
      });
      markerRef.current = marker;
    } else {
      markerRef.current.setLngLat(toLngLat(value));
    }
    const placedHere = lastPicked.current && lastPicked.current[0] === value[0] && lastPicked.current[1] === value[1];
    if (!placedHere) map.easeTo({ center: toLngLat(value), zoom: Math.max(map.getZoom(), PICKED_ZOOM), duration: 800 });
  }, [value]);

  return (
    <div className="grid gap-2">
      <div className="relative h-72 overflow-hidden rounded-2xl border border-line bg-surface-raised">
        {/* size-full, not absolute: MapLibre's CSS sets position: relative on the map element and would collapse an absolute one to zero height. */}
        <div ref={containerRef} className="size-full" role="region" aria-label="Pick the station location on the map" />
        {styleFailed && (
          <p role="alert" className="absolute inset-x-3 bottom-3 rounded-xl bg-surface/95 p-3 text-center text-xs text-ink-secondary">
            The map could not load. Type the latitude and longitude instead.
          </p>
        )}
      </div>
      <p className="text-xs text-ink-secondary">Tap the map to place the pin, or drag it to the exact spot.</p>
    </div>
  );
}
