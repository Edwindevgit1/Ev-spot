import type { LayerSpecification, SourceSpecification, StyleSpecification } from "maplibre-gl";
import { GLYPHS_URL, TERRAIN_TILES, VECTOR_STYLE_URL } from "../config/map.config";
import { PALETTES, type MapPalette } from "../lib/palette";
import type { ResolvedTheme } from "../types/map.types";

export const TERRAIN_SOURCE = "terrain-dem";
export const BUILDINGS_3D_LAYER = "building-3d";
const HILLSHADE_LAYER = "terrain-hillshade";

let baseStyle: Promise<StyleSpecification> | null = null;

/** The OpenFreeMap style is fetched once per page load; each theme works on its own copy. */
function loadBaseStyle(): Promise<StyleSpecification> {
  baseStyle ??= fetch(VECTOR_STYLE_URL)
    .then((r) => {
      if (!r.ok) throw new Error("Map style could not be loaded");
      return r.json() as Promise<StyleSpecification>;
    })
    .catch((e) => {
      baseStyle = null; // let the next attempt retry
      throw e;
    });
  return baseStyle;
}

const demSource = (): SourceSpecification => ({
  type: "raster-dem",
  tiles: [TERRAIN_TILES.url],
  encoding: "terrarium",
  tileSize: 256,
  maxzoom: TERRAIN_TILES.maxzoom,
  attribution: TERRAIN_TILES.attribution,
});

type Paint = Record<string, unknown>;
const setPaint = (layer: LayerSpecification, values: Paint) => {
  layer.paint = { ...(layer.paint as Paint | undefined), ...values } as never;
};

/** Recolours one vector-basemap layer by what it draws, judged from the OpenFreeMap layer ids. */
function recolor(layer: LayerSpecification, p: MapPalette["basemap"]) {
  const id = layer.id;
  switch (layer.type) {
    case "background":
      if (p.land) setPaint(layer, { "background-color": p.land });
      break;
    case "raster":
      if (p.rasterBrightness !== undefined) setPaint(layer, { "raster-brightness-max": p.rasterBrightness, "raster-saturation": -0.6 });
      break;
    case "fill": {
      let color: string | undefined;
      if (id === "water") color = p.water;
      else if (/^(park|landcover_(wood|grass|wetland)|landuse_pitch)$/.test(id)) color = p.green;
      else if (id === "landcover_sand") color = p.sand;
      else if (id === "building") color = p.building;
      else if (/^landuse_/.test(id) || id === "aeroway_fill") color = p.landuse;
      if (color) setPaint(layer, { "fill-color": color });
      if (id === "building" && p.casing) setPaint(layer, { "fill-outline-color": p.casing });
      if (id === "park" && p.green) setPaint(layer, { "fill-outline-color": p.green });
      break;
    }
    case "fill-extrusion":
      if (p.building3d) setPaint(layer, { "fill-extrusion-color": p.building3d });
      break;
    case "line": {
      let color: string | undefined;
      if (/casing/.test(id)) color = p.casing;
      else if (/^waterway/.test(id)) color = p.water;
      else if (/^boundary/.test(id)) color = p.boundary;
      else if (/rail|transit/.test(id)) color = p.rail;
      else if (/path_pedestrian|^park_outline|^aeroway/.test(id)) color = p.roadMinor;
      else if (/motorway|trunk/.test(id)) color = p.roadMajor;
      else if (/secondary_tertiary|primary/.test(id)) color = p.roadMid;
      else if (/^(road|tunnel|bridge)_/.test(id)) color = p.roadMinor;
      if (color) setPaint(layer, { "line-color": color });
      break;
    }
    case "symbol": {
      const color = /water/.test(id) ? p.labelWater : /highway|road_shield/.test(id) ? p.labelRoad : p.labelPlace;
      if (color) setPaint(layer, { "text-color": color });
      if (p.halo) setPaint(layer, { "text-halo-color": p.halo });
      if (p.hideIcons && /^(poi_|label_|airport)/.test(id)) setPaint(layer, { "icon-opacity": 0 });
      break;
    }
  }
}

/** Layers that add terrain relief and 3D depth, shared by the vector and Google basemaps. */
function addRelief(style: StyleSpecification, palette: MapPalette, beforeId?: string) {
  style.sources[TERRAIN_SOURCE] = demSource();
  const hillshade: LayerSpecification = {
    id: HILLSHADE_LAYER,
    type: "hillshade",
    source: TERRAIN_SOURCE,
    paint: {
      "hillshade-exaggeration": palette.hillshade.exaggeration,
      "hillshade-shadow-color": palette.hillshade.shadow,
      "hillshade-highlight-color": palette.hillshade.highlight,
      "hillshade-accent-color": palette.hillshade.accent,
    },
  };
  const at = beforeId ? style.layers.findIndex((l) => l.id === beforeId) : -1;
  if (at >= 0) style.layers.splice(at, 0, hillshade);
  else style.layers.push(hillshade);
  style.sky = {
    "sky-color": palette.sky.sky,
    "horizon-color": palette.sky.horizon,
    "fog-color": palette.sky.fog,
    "sky-horizon-blend": 0.5,
    "horizon-fog-blend": 0.6,
    "fog-ground-blend": 0.4,
    "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 1, 10, 1, 12, 0],
  };
}

/** The default basemap: OpenFreeMap vector tiles, recoloured for the theme, with relief and 3D buildings. */
async function vectorStyle(theme: ResolvedTheme): Promise<StyleSpecification> {
  const palette = PALETTES[theme];
  const style = structuredClone(await loadBaseStyle());
  for (const layer of style.layers) {
    // Flat footprints stay at every zoom; the 3D layer draws over them when 3D is on.
    if (layer.id === "building") delete (layer as { maxzoom?: number }).maxzoom;
    // 3D buildings are hidden until the 3D mode fades them in.
    if (layer.id === BUILDINGS_3D_LAYER) {
      setPaint(layer, { "fill-extrusion-opacity": 0, "fill-extrusion-opacity-transition": { duration: 900, delay: 0 } });
    }
    recolor(layer, palette.basemap);
  }
  addRelief(style, palette, "waterway_tunnel");
  return style;
}

/** Google's 2D tiles as a raster basemap. No 3D buildings, but the same relief, markers and controls. */
function googleStyle(tileUrl: string, theme: ResolvedTheme): StyleSpecification {
  const palette = PALETTES[theme];
  const style: StyleSpecification = {
    version: 8,
    glyphs: GLYPHS_URL,
    sources: {
      google: { type: "raster", tiles: [tileUrl], tileSize: 256, maxzoom: 21, attribution: "Map data &copy; Google" },
    },
    layers: [{ id: "google", type: "raster", source: "google" }],
  };
  addRelief(style, { ...palette, hillshade: { ...palette.hillshade, exaggeration: 0.15 } });
  return style;
}

export function buildStyle(opts: { theme: ResolvedTheme; googleTileUrl: string | null }): Promise<StyleSpecification> {
  return opts.googleTileUrl ? Promise.resolve(googleStyle(opts.googleTileUrl, opts.theme)) : vectorStyle(opts.theme);
}
