import type { FeatureCollection } from "geojson";
import type { GeoJSONSource, Map as MapLibreMap, SymbolLayerSpecification } from "maplibre-gl";
import type { ChargerStatus } from "../../../components/ui/status-badge";
import type { DrivingRoute, Station, UserPosition } from "../types/map.types";
import { toLngLat } from "./geo";
import type { MapPalette } from "./palette";
import { drawPin, pinImageId } from "./pins";

/*
 * Everything the app draws on top of the basemap: stations (clustered), the route and the accuracy circle.
 * They are GL layers, not DOM markers, so thousands of stations stay fast and every pin stays glued to the
 * ground when the map tilts, rotates or follows 3D terrain.
 */

export const LAYER = {
  clusterHalo: "stations-cluster-halo",
  clusters: "stations-clusters",
  clusterCount: "stations-cluster-count",
  points: "stations-points",
  selected: "stations-selected",
} as const;
/** Layers that respond to clicks, topmost first. */
export const CLICKABLE_LAYERS = [LAYER.selected, LAYER.points, LAYER.clusters] as const;

const SRC = { stations: "stations", route: "route", accuracy: "accuracy" } as const;
const ROUTE_CASING = "route-casing";
const ROUTE_LINE = "route-line";
const ACCURACY = "accuracy-circle";
const STATUSES: ChargerStatus[] = ["available", "busy", "offline"];
const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };
const FONT = ["Noto Sans Bold"];

/** Adds sources, images and layers. Call after every style load (a new style starts without them). */
export function installOverlays(map: MapLibreMap, o: MapPalette["overlay"]) {
  for (const status of STATUSES) {
    const { image, pixelRatio } = drawPin(status, o);
    if (map.hasImage(pinImageId(status))) map.removeImage(pinImageId(status));
    map.addImage(pinImageId(status), image, { pixelRatio });
  }

  map.addSource(SRC.stations, { type: "geojson", data: EMPTY, cluster: true, clusterRadius: 52, clusterMaxZoom: 14 });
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

  const clusterRadius: unknown[] = ["step", ["get", "point_count"], 17, 10, 21, 50, 26, 200, 31];
  map.addLayer({
    id: LAYER.clusterHalo,
    type: "circle",
    source: SRC.stations,
    filter: ["has", "point_count"],
    paint: { "circle-color": o.clusterHalo, "circle-radius": ["+", clusterRadius, 7] as never },
  });
  map.addLayer({
    id: LAYER.clusters,
    type: "circle",
    source: SRC.stations,
    filter: ["has", "point_count"],
    paint: { "circle-color": o.cluster, "circle-radius": clusterRadius as never, "circle-stroke-color": o.routeCasing, "circle-stroke-width": 2 },
  });
  map.addLayer({
    id: LAYER.clusterCount,
    type: "symbol",
    source: SRC.stations,
    filter: ["has", "point_count"],
    layout: {
      "text-field": ["get", "point_count_abbreviated"],
      "text-font": FONT,
      "text-size": 13,
      "text-allow-overlap": true,
      "text-ignore-placement": true,
    },
    paint: { "text-color": o.clusterText },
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
    filter: ["!", ["has", "point_count"]],
    layout: { ...pin, "icon-size": ["interpolate", ["linear"], ["zoom"], 3, 0.6, 12, 0.85, 17, 1] },
  });
  map.addLayer({
    id: LAYER.selected,
    type: "symbol",
    source: SRC.stations,
    filter: ["==", ["get", "id"], ""],
    layout: { ...pin, "icon-size": 1.3 },
  });
}

export function setStations(map: MapLibreMap, stations: Station[]) {
  const src = map.getSource(SRC.stations) as GeoJSONSource | undefined;
  src?.setData({
    type: "FeatureCollection",
    features: stations.map((s) => ({
      type: "Feature",
      properties: { id: s.id, status: s.status },
      geometry: { type: "Point", coordinates: toLngLat(s.position) },
    })),
  });
}

export function setSelectedStation(map: MapLibreMap, id: string | null) {
  if (map.getLayer(LAYER.selected)) map.setFilter(LAYER.selected, ["==", ["get", "id"], id ?? ""]);
}

export function setRoute(map: MapLibreMap, route: DrivingRoute | null) {
  const src = map.getSource(SRC.route) as GeoJSONSource | undefined;
  src?.setData(
    route
      ? { type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: route.path.map(toLngLat) } }
      : EMPTY,
  );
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
