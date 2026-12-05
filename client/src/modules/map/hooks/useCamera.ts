import type { Map as MapLibreMap } from "maplibre-gl";
import { useEffect, useState } from "react";

/** Live bearing and pitch of the map camera, for controls that show or change them. */
export function useCamera(map: MapLibreMap | null) {
  const [camera, setCamera] = useState({ bearing: 0, pitch: 0 });
  useEffect(() => {
    if (!map) return;
    const read = () => setCamera({ bearing: map.getBearing(), pitch: map.getPitch() });
    read();
    map.on("rotate", read);
    map.on("pitch", read);
    map.on("moveend", read);
    return () => {
      map.off("rotate", read);
      map.off("pitch", read);
      map.off("moveend", read);
    };
  }, [map]);
  return camera;
}
