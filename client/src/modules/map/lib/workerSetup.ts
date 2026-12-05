import { setWorkerUrl } from "maplibre-gl";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";

/*
 * MapLibre 6 looks for its worker file next to the map chunk (new URL("./maplibre-gl-worker.mjs", import.meta.url)).
 * Bundlers do not emit that file, so the map would load with no worker and never draw tiles.
 * Importing it as a URL makes Vite emit and hash it, and we hand that address to MapLibre.
 * Imported for its side effect, once, before the first map is created.
 */
setWorkerUrl(workerUrl);
