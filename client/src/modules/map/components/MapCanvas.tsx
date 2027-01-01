import type { Point } from "geojson";
import { AttributionControl, LngLatBounds, Map as MapLibreMap, Marker, type StyleSpecification } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { LoaderCircle, TriangleAlert } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { CAMERA, DEFAULT_3D_BEARING, DEFAULT_CENTER, DEFAULT_ZOOM, MAX_PITCH_3D, MAX_ZOOM, MIN_ZOOM, MODE_TRANSITION_MS, TERRAIN_EXAGGERATION, USER_ZOOM } from "../../../lib/map/map.config";
import { boundsFromMap, toLngLat } from "../../../lib/map/geo";
import "../../../lib/map/workerSetup";
import { handleMapWarnings } from "../../../lib/map/mapWarnings";
import { CLICKABLE_LAYERS, installOverlays, setAccuracy, setRoute, setSelectedStation, setStations } from "../lib/overlays";
import { PALETTES } from "../../../lib/map/palette";
import { BUILDINGS_3D_LAYER, buildStyle, TERRAIN_SOURCE } from "../../../lib/map/mapStyle.service";
import type { Basemap, DrivingRoute, FocusRequest, LatLng, MapMode, ResolvedTheme, Station, UserPosition, Viewport } from "../../../lib/map/map.types";

/** Style used only until the real one has been fetched, so the map can be created straight away. */
const BLANK_STYLE: StyleSpecification = { version: 8, sources: {}, layers: [] };

interface Props {
  mode: MapMode;
  theme: ResolvedTheme;
  basemap: Basemap;
  googleTileUrl: string | null;
  user: UserPosition | null;
  locateTick: number;
  destination: LatLng | null;
  route: DrivingRoute | null;
  stations: Station[];
  /** Station id -> its number in the assistant's current suggestions. Those stations are drawn with a numbered badge. */
  suggested?: ReadonlyMap<string, number>;
  selectedStationId: string | null;
  focus: FocusRequest | null;
  onMapReady: (map: MapLibreMap | null) => void;
  onMapClick: (p: LatLng) => void;
  /** True while the next tap picks a point: a tap on a charger or cluster picks it too, instead of opening it. */
  picking?: boolean;
  /** The start the driver picked or typed in, marked on the map; null or absent while the trip starts where they are. */
  start?: LatLng | null;
  onSelectStation: (id: string) => void;
  onViewportChange: (v: Viewport) => void;
}

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
function webglSupported(): boolean {
  try {
    const canvas = document.createElement("canvas");
    return !!(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch {
    return false;
  }
}
const prefersReducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Full-bleed MapLibre map. Sizing and stacking are the parent's job; this just fills it. */
export function MapCanvas(props: Props) {
  const { mode, theme, basemap, googleTileUrl, user, locateTick, destination, route, stations, suggested, selectedStationId, focus, start = null } = props;

  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  /** Bumps after every style load. Effects that draw on the map list it, so they redraw on a new style. */
  const [styleVersion, setStyleVersion] = useState(0);
  const [supported] = useState(webglSupported);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  // Event handlers are registered once, so they read the latest callbacks and values through this ref.
  const latest = useRef({ ...props });
  useEffect(() => {
    latest.current = { ...props };
  });
  const styleTheme = useRef<ResolvedTheme>(theme);
  /**
   * False from the moment a new style is set until it has loaded. MapLibre throws for changes to the style made in between, and
   * styleVersion does not tell: an effect can run for the last style when the next one has already been set.
   */
  const styleReady = useRef(false);

  // The DOM markers, only ever one of each. Declared here because they go when their map does.
  const userMarker = useRef<Marker | null>(null);
  const destMarker = useRef<Marker | null>(null);
  const startMarker = useRef<Marker | null>(null);

  // Create the map once.
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !supported) return;
    const map = new MapLibreMap({
      container,
      style: BLANK_STYLE,
      center: toLngLat(DEFAULT_CENTER),
      zoom: DEFAULT_ZOOM,
      minZoom: MIN_ZOOM,
      maxZoom: MAX_ZOOM,
      maxPitch: 0, // flat until 3D is switched on
      renderWorldCopies: false, // one world only, no repeated maps when zoomed out
      attributionControl: false,
      canvasContextAttributes: { antialias: true },
    });
    mapRef.current = map;
    handleMapWarnings(map);
    map.addControl(new AttributionControl({ compact: true }), "bottom-right");
    // MapLibre opens the credits on first load. On a phone that would sit on top of the trip card, so start
    // collapsed there; the (i) button still opens them, and they stay open on wider screens until the map is moved.
    if (container.clientWidth < 640) map.once("idle", () => container.querySelector(".maplibregl-ctrl-attrib")?.classList.remove("maplibregl-compact-show"));

    map.on("style.load", () => {
      styleReady.current = true;
      installOverlays(map, PALETTES[styleTheme.current].overlay);
      setStyleVersion((v) => v + 1);
    });
    map.on("error", () => {
      // Only a missing style is worth telling the user about. handleMapWarnings logs every error.
      if (!map.isStyleLoaded() && !map.getStyle()?.layers?.length) setError("The map could not load. Check your connection and try again.");
    });
    map.on("moveend", () => latest.current.onViewportChange({ bounds: boundsFromMap(map.getBounds()), zoom: map.getZoom() }));

    map.on("click", (e) => {
      const layers = CLICKABLE_LAYERS.filter((id) => map.getLayer(id));
      const hit = layers.length ? map.queryRenderedFeatures(e.point, { layers })[0] : undefined;
      if (!hit || latest.current.picking) {
        latest.current.onMapClick([e.lngLat.lat, e.lngLat.lng]);
        return;
      }
      const center = (hit.geometry as Point).coordinates as [number, number];
      map.easeTo({ center, zoom: Math.max(map.getZoom(), 13), offset: [0, -70], duration: 700 });
      latest.current.onSelectStation(hit.properties.id as string);
    });
    for (const id of CLICKABLE_LAYERS) {
      map.on("mouseenter", id, () => (map.getCanvas().style.cursor = "pointer"));
      map.on("mouseleave", id, () => (map.getCanvas().style.cursor = ""));
    }

    latest.current.onMapReady(map);
    return () => {
      latest.current.onMapReady(null);
      map.remove();
      mapRef.current = null;
      // A marker stays attached to the map it was added to, so the next map needs new ones (React's development mode builds the map twice).
      for (const marker of [userMarker, destMarker, startMarker]) {
        marker.current?.remove();
        marker.current = null;
      }
      styleReady.current = false;
      setStyleVersion(0);
    };
  }, [supported]);

  // Load (and reload) the basemap for the theme.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    let cancelled = false;
    buildStyle({ theme, googleTileUrl: basemap === "google" ? googleTileUrl : null })
      .then((style) => {
        if (cancelled) return;
        setError(null);
        styleTheme.current = theme;
        styleReady.current = false;
        map.setStyle(style, { diff: false });
      })
      .catch(() => !cancelled && setError("The map could not load. Check your connection and try again."));
    return () => {
      cancelled = true;
    };
  }, [theme, basemap, googleTileUrl, attempt]);

  // 2D / 3D. The camera eases to the new tilt around the same spot and zoom; relief and buildings fade in with it.
  const prevMode = useRef(mode);
  const terrainTween = useRef(0);
  useEffect(() => {
    const map = mapRef.current;
    // Not lost: this runs again when the style has loaded.
    if (!map || !styleReady.current) return;
    const changed = prevMode.current !== mode;
    prevMode.current = mode;
    const is3d = mode === "3d";
    cancelAnimationFrame(terrainTween.current);

    const hasSource = !!map.getSource(TERRAIN_SOURCE);
    const setTerrain = (exaggeration: number) => map.setTerrain({ source: TERRAIN_SOURCE, exaggeration });
    if (map.getLayer(BUILDINGS_3D_LAYER)) map.setPaintProperty(BUILDINGS_3D_LAYER, "fill-extrusion-opacity", is3d ? 0.88 : 0);

    const tweenTerrain = (from: number, to: number, done?: () => void) => {
      if (!hasSource) return done?.();
      if (prefersReducedMotion() || !changed) {
        setTerrain(to);
        return done?.();
      }
      const start = performance.now();
      const step = (now: number) => {
        if (!styleReady.current) return;
        const t = Math.min(1, (now - start) / MODE_TRANSITION_MS);
        setTerrain(from + (to - from) * easeInOut(t));
        if (t < 1) terrainTween.current = requestAnimationFrame(step);
        else done?.();
      };
      terrainTween.current = requestAnimationFrame(step);
    };

    if (is3d) {
      map.setMaxPitch(MAX_PITCH_3D);
      if (changed) {
        const bearing = Math.abs(map.getBearing()) < 1 ? DEFAULT_3D_BEARING : map.getBearing();
        map.easeTo({ pitch: CAMERA["3d"].pitch, bearing, duration: MODE_TRANSITION_MS, easing: easeInOut });
      }
      tweenTerrain(0.001, TERRAIN_EXAGGERATION);
    } else {
      const flatten = () => {
        if (prevMode.current !== "2d") return;
        map.setTerrain(null);
        if (map.getPitch() < 1) map.setMaxPitch(0);
      };
      if (changed) {
        map.easeTo({ pitch: CAMERA["2d"].pitch, bearing: CAMERA["2d"].bearing ?? 0, duration: MODE_TRANSITION_MS, easing: easeInOut });
        tweenTerrain(TERRAIN_EXAGGERATION, 0.001, flatten);
      } else {
        flatten();
      }
    }
    return () => cancelAnimationFrame(terrainTween.current);
  }, [mode, styleVersion]);

  // Data layers.
  useEffect(() => {
    const map = mapRef.current;
    if (map && styleVersion) setStations(map, stations, suggested);
  }, [stations, suggested, styleVersion]);

  useEffect(() => {
    const map = mapRef.current;
    if (map && styleVersion) setSelectedStation(map, selectedStationId);
  }, [selectedStationId, styleVersion]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleVersion) return;
    setRoute(map, route);
    if (route && route.path.length > 1) {
      const bounds = route.path.reduce((b, p) => b.extend(toLngLat(p)), new LngLatBounds(toLngLat(route.path[0]!), toLngLat(route.path[0]!)));
      map.fitBounds(bounds, { padding: { top: 120, bottom: 270, left: 90, right: 90 }, maxZoom: 16, duration: 1200 });
    }
  }, [route, styleVersion]);

  useEffect(() => {
    const map = mapRef.current;
    if (map && styleVersion) setAccuracy(map, user);
  }, [user, styleVersion]);

  // The user's dot and the chosen destination are DOM markers: only ever one of each.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!user) {
      userMarker.current?.remove();
      userMarker.current = null;
      return;
    }
    if (!userMarker.current) {
      const el = document.createElement("span");
      el.className = "evmap-user";
      userMarker.current = new Marker({ element: el }).setLngLat(toLngLat(user.position)).addTo(map);
    } else {
      userMarker.current.setLngLat(toLngLat(user.position));
    }
  }, [user, styleVersion]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!destination) {
      destMarker.current?.remove();
      destMarker.current = null;
      return;
    }
    if (!destMarker.current) {
      const wrap = document.createElement("div");
      wrap.style.cssText = "width:28px;height:36px";
      const pin = document.createElement("span");
      pin.className = "evmap-dest";
      wrap.appendChild(pin);
      destMarker.current = new Marker({ element: wrap, anchor: "top-left", offset: [-14, -34] }).setLngLat(toLngLat(destination)).addTo(map);
    } else {
      destMarker.current.setLngLat(toLngLat(destination));
    }
  }, [destination, styleVersion]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (!start) {
      startMarker.current?.remove();
      startMarker.current = null;
      return;
    }
    if (!startMarker.current) {
      const el = document.createElement("span");
      el.className = "evmap-start";
      el.title = "Start";
      startMarker.current = new Marker({ element: el }).setLngLat(toLngLat(start)).addTo(map);
    } else {
      startMarker.current.setLngLat(toLngLat(start));
    }
  }, [start, styleVersion]);

  // Camera: first position fix and the locate button.
  const flewOnce = useRef(false);
  const lastTick = useRef(locateTick);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !user) return;
    const manual = locateTick !== lastTick.current;
    lastTick.current = locateTick;
    if (flewOnce.current && !manual) return;
    flewOnce.current = true;
    map.flyTo({ center: toLngLat(user.position), zoom: Math.max(map.getZoom(), USER_ZOOM), duration: 1600 });
  }, [user, locateTick]);

  // Camera: search results.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !focus) return;
    if (focus.bounds) {
      const { west, south, east, north } = focus.bounds;
      map.fitBounds(
        [
          [west, south],
          [east, north],
        ],
        { padding: 70, maxZoom: 17, duration: 1800 },
      );
    } else {
      map.flyTo({ center: toLngLat(focus.position), zoom: focus.zoom ?? 14, duration: 1800 });
    }
  }, [focus]);

  const retry = useCallback(() => {
    setError(null);
    setAttempt((a) => a + 1);
  }, []);

  return (
    <div className="relative size-full bg-bg">
      {/* size-full, not absolute: MapLibre's own CSS sets position: relative on this element and beats Tailwind's layered utilities. */}
      <div ref={containerRef} className="size-full" role="region" aria-label="Map" />
      {styleVersion === 0 && !error && supported && (
        <div className="absolute inset-0 grid place-items-center bg-bg" role="status" aria-label="Loading map">
          <LoaderCircle className="size-7 animate-spin text-ink-secondary" />
        </div>
      )}
      {(error || !supported) && (
        <div className="absolute inset-0 grid place-items-center bg-bg p-6" role="alert">
          <div className="grid max-w-xs justify-items-center gap-3 text-center">
            <TriangleAlert className="size-7 text-ink-secondary" aria-hidden />
            <p className="text-sm text-ink-secondary">{error ?? "This browser or device can't draw the map. It needs WebGL, which may be turned off."}</p>
            {supported && (
              <button type="button" onClick={retry} className="focus-ring rounded-full border border-line bg-surface px-4 py-2 text-sm font-medium hover:bg-surface-hover">
                Try again
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
