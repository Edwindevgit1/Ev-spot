import type { ResolvedTheme } from "../types/map.types";

/**
 * Map colours per theme, taken from the EV Spot tokens (styles/theme.css): cream, forest, sage, earth and obsidian.
 * Every `undefined` basemap entry means "keep the original OpenFreeMap colour".
 */
export interface MapPalette {
  basemap: {
    land?: string;
    water?: string;
    green?: string;
    landuse?: string;
    sand?: string;
    building?: string;
    building3d?: string;
    casing?: string;
    roadMinor?: string;
    roadMid?: string;
    roadMajor?: string;
    rail?: string;
    boundary?: string;
    labelPlace?: string;
    labelRoad?: string;
    labelWater?: string;
    halo?: string;
    hideIcons?: boolean;
    rasterBrightness?: number;
  };
  hillshade: { shadow: string; highlight: string; accent: string; exaggeration: number };
  sky: { sky: string; horizon: string; fog: string };
  overlay: {
    cluster: string;
    clusterText: string;
    clusterHalo: string;
    route: string;
    routeCasing: string;
    pinStroke: string;
    pinGlyph: string;
    accuracy: string;
    status: { available: string; busy: string; offline: string };
  };
}

export const PALETTES: Record<ResolvedTheme, MapPalette> = {
  light: {
    basemap: {
      water: "#a9cdd3",
      green: "#d3e0b9",
      landuse: "#efe9dc",
      sand: "#efe4c4",
      building3d: "#e2dbcb",
    },
    hillshade: { shadow: "#7d6a52", highlight: "#ffffff", accent: "#9a8668", exaggeration: 0.3 },
    sky: { sky: "#9cc4d8", horizon: "#f6efd2", fog: "#f8f4f0" },
    overlay: {
      cluster: "#01472e",
      clusterText: "#fefae0",
      clusterHalo: "rgba(1,71,46,0.2)",
      route: "#01472e",
      routeCasing: "#fefae0",
      pinStroke: "#fefae0",
      pinGlyph: "#ffffff",
      accuracy: "#01472e",
      status: { available: "#166534", busy: "#b45309", offline: "#b91c1c" },
    },
  },
  dark: {
    basemap: {
      land: "#1a1714",
      water: "#0e2527",
      green: "#232a20",
      landuse: "#201d19",
      sand: "#27231c",
      building: "#2a2620",
      building3d: "#3d372e",
      casing: "#15120f",
      roadMinor: "#34302a",
      roadMid: "#443e34",
      roadMajor: "#5c5240",
      rail: "#38342d",
      boundary: "#56604c",
      labelPlace: "#ece6d0",
      labelRoad: "#aaa391",
      labelWater: "#78aaa7",
      halo: "#1a1714",
      hideIcons: true,
      rasterBrightness: 0.2,
    },
    hillshade: { shadow: "#000000", highlight: "#4a4438", accent: "#2b261f", exaggeration: 0.45 },
    sky: { sky: "#0f1417", horizon: "#2d2720", fog: "#1a1714" },
    overlay: {
      cluster: "#ccd5ae",
      clusterText: "#01472e",
      clusterHalo: "rgba(204,213,174,0.22)",
      route: "#ccd5ae",
      routeCasing: "#1a1714",
      pinStroke: "#1a1714",
      pinGlyph: "#1a1714",
      accuracy: "#ccd5ae",
      status: { available: "#4ade80", busy: "#fbbf24", offline: "#f87171" },
    },
  },
};
