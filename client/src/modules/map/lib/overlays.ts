import type { FeatureCollection } from "geojson";
import type { ExpressionSpecification, GeoJSONSource, Map as MapLibreMap, SymbolLayerSpecification } from "maplibre-gl";
import type { ChargerStatus } from "../../../components/ui/status-badge";
import type { DrivingRoute, Station, UserPosition } from "../../../lib/map/map.types";
import { toLngLat } from "../../../lib/map/geo";
import type { MapPalette } from "../../../lib/map/palette";
import { AGENT_BADGE_MAX, agentBadgeLabel, agentPinImageId, drawPin, pinImageId } from "./pins";

/*
 * Everything the app draws on top of the basemap: stations (individual pins at every zoom), the route and the accuracy circle.
 * They are GL layers, not DOM markers, so thousands of stations stay fast and every pin stays glued to the
 * ground when the map tilts, rotates or follows 3D terrain.
 */

export const LAYER = {
  points: "stations-points",
  /** Stations the charging assistant suggested: the same source, drawn with a numbered badge. */
  agent: "stations-agent",
  selected: "stations-selected",
} as const;
/** Layers that respond to clicks, topmost first. */
export const CLICKABLE_LAYERS = [LAYER.selected, LAYER.agent, LAYER.points] as const;

const SRC = { stations: "stations", route: "route", accuracy: "accuracy" } as const;
const ROUTE_CASING = "route-casing";
const ROUTE_LINE = "route-line";
const ACCURACY = "accuracy-circle";
const STATUSES: ChargerStatus[] = ["available", "busy", "offline"];
const AGENT_ICON: ExpressionSpecification = ["concat", "agent-", ["get", "status"], "-", ["get", "badge"]];
const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };

/** Adds sources, images and layers. Call after every style load (a new style starts without them). */
export function installOverlays(map: MapLibreMap, o: MapPalette["overlay"]) {
  for (const status of STATUSES) {
    const { image, pixelRatio } = drawPin(status, o);
    if (map.hasImage(pinImageId(status))) map.removeImage(pinImageId(status));
    map.addImage(pinImageId(status), image, { pixelRatio });
  }

  const badges = [...Array.from({ length: AGENT_BADGE_MAX }, (_, i) => String(i + 1)), "more"];
  for (const status of STATUSES) {
    for (const label of badges) {
      const id = agentPinImageId(status, label);
      const { image, pixelRatio } = drawPin(status, o, label);
      if (map.hasImage(id)) map.removeImage(id);
      map.addImage(id, image, { pixelRatio });
    }
  }

  map.addSource(SRC.stations, { type: "geojson", data: EMPTY });
  map.addSource(SRC.route, { type: "geojson", data: EMPTY, lineMetrics: true });
  map.addSource(SRC.accuracy, { type: "geojson", data: EMPTY });

  map.addLayer({
    id: ACCURACY,
    type: "circle",
    source: SRC.accuracy,
    paint: {
      "circle-color": o.accuracy,
      "circle-opacity": 0.1,
      "circle-stroke-color": o.accuracy,
      "circle-stroke-opacity": 0.45,
      "circle-stroke-width": 1,
      "circle-pitch-alignment": "map",
      "circle-pitch-scale": "map",
      // Set per position in setAccuracy: metres have to be converted to pixels for the user's latitude.
      "circle-radius": 0,
    },
  });
  map.addLayer({
    id: ROUTE_CASING,
    type: "line",
    source: SRC.route,
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": o.routeCasing, "line-width": ["interpolate", ["linear"], ["zoom"], 4, 5, 16, 14], "line-opacity": 0.85 },
  });
  map.addLayer({
    id: ROUTE_LINE,
    type: "line",
    source: SRC.route,
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": o.route, "line-width": ["interpolate", ["linear"], ["zoom"], 4, 3, 16, 8] },
  });

  const pin: SymbolLayerSpecification["layout"] = {
    "icon-image": ["concat", "station-", ["get", "status"]],
    "icon-anchor": "bottom",
    "icon-allow-overlap": true,
    "icon-ignore-placement": true,
    // Keeps the pin upright on screen while the map tilts, instead of lying flat on the ground.
    "icon-pitch-alignment": "viewport",
  };
  map.addLayer({
    id: LAYER.points,
    type: "symbol",
    source: SRC.stations,
    filter: ["!", ["has", "badge"]],
    layout: { ...pin, "icon-size": ["interpolate", ["linear"], ["zoom"], 3, 0.6, 12, 0.85, 17, 1] },
  });
  map.addLayer({
    id: LAYER.agent,
    type: "symbol",
    source: SRC.stations,
    filter: ["has", "badge"],
    layout: { ...pin, "icon-image": AGENT_ICON, "icon-size": ["interpolate", ["linear"], ["zoom"], 3, 0.75, 12, 1, 17, 1.15] },
  });
  map.addLayer({
    id: LAYER.selected,
    type: "symbol",
    source: SRC.stations,
    filter: ["==", ["get", "id"], ""],
    // A suggested station keeps its numbered badge when it is the selected one.
    layout: { ...pin, "icon-image": ["case", ["has", "badge"], AGENT_ICON, ["concat", "station-", ["get", "status"]]], "icon-size": 1.3 },
  });
}

/** The features for the stations source. A station the assistant suggested carries its number (`rank`) and badge label. */
export function stationFeatures(stations: Station[], suggested?: ReadonlyMap<string, number>): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: stations.map((s) => {
      const position = suggested?.get(s.id);
      return {
        type: "Feature",
        properties: position === undefined ? { id: s.id, status: s.status } : { id: s.id, status: s.status, rank: position, badge: agentBadgeLabel(position) },
        geometry: { type: "Point", coordinates: toLngLat(s.position) },
      };
    }),
  };
}

export function setStations(map: MapLibreMap, stations: Station[], suggested?: ReadonlyMap<string, number>) {
  const src = map.getSource(SRC.stations) as GeoJSONSource | undefined;
  src?.setData(stationFeatures(stations, suggested));
}

export function setSelectedStation(map: MapLibreMap, id: string | null) {
  if (map.getLayer(LAYER.selected)) map.setFilter(LAYER.selected, ["==", ["get", "id"], id ?? ""]);
}

export function setRoute(map: MapLibreMap, route: DrivingRoute | null) {
  const src = map.getSource(SRC.route) as GeoJSONSource | undefined;
  src?.setData(route ? { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: route.path.map(toLngLat) } } : EMPTY);
}

/** Draws the accuracy circle. Its pixel radius is recomputed per zoom from metres, so it stays true to the ground. */
export function setAccuracy(map: MapLibreMap, user: UserPosition | null) {
  const src = map.getSource(SRC.accuracy) as GeoJSONSource | undefined;
  if (!src) return;
  if (!user) {
    src.setData(EMPTY);
    return;
  }
  const [lat] = user.position;
  const metersPerPixelAtZ0 = 78271.517 * Math.cos((lat * Math.PI) / 180);
  src.setData({ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: toLngLat(user.position) } });
  map.setPaintProperty(ACCURACY, "circle-radius", ["interpolate", ["exponential", 2], ["zoom"], 0, user.accuracy / metersPerPixelAtZ0, 22, (user.accuracy / metersPerPixelAtZ0) * 2 ** 22]);
}
