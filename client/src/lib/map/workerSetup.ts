import { setWorkerUrl } from "maplibre-gl";

/*
 * MapLibre 6 looks for its worker file next to the map chunk (new URL("./maplibre-gl-worker.mjs", import.meta.url)).
 * Bundlers do not put that file there, so the map would load with no worker and never draw tiles.
 * Naming it here makes Next.js emit it as a file of its own, and we hand that address to MapLibre.
 * Imported for its side effect, once, before the first map is created.
 */
setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).href);
