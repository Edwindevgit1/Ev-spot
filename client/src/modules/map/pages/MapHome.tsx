import { useState } from "react";
import { UserSidebar } from "../../user";
import { MapCanvas } from "../components/MapCanvas";
import { MapPanel } from "../components/MapPanel";
import { useDrivingRoute } from "../hooks/useDrivingRoute";
import { useGeolocation } from "../hooks/useGeolocation";
import { useGoogleTiles } from "../hooks/useGoogleTiles";
import type { Basemap, LatLng } from "../types/map.types";

/** Signed-in home: the map fills the screen as the background, with the dock and a small control panel floating above. */
export default function MapHome() {
  const { status, current, locate, locateTick } = useGeolocation();
  const [destination, setDestination] = useState<LatLng | null>(null);
  const [basemap, setBasemap] = useState<Basemap>("osm");
  const google = useGoogleTiles(basemap === "google");
  const { route, loading, error } = useDrivingRoute(current?.position ?? null, destination);

  return (
    <div className="relative h-dvh overflow-hidden bg-bg text-ink">
      {/* isolate keeps Leaflet's internal z-indexes below the dock and panel. */}
      <div className="absolute inset-0 isolate z-0">
        <MapCanvas
          basemap={basemap}
          googleTileUrl={google.url}
          user={current}
          locateTick={locateTick}
          destination={destination}
          route={route}
          onPickDestination={setDestination}
        />
      </div>
      <UserSidebar />
      <MapPanel
        geoStatus={status}
        origin={current?.position ?? null}
        destination={destination}
        route={route}
        routeLoading={loading}
        routeError={error}
        basemap={basemap}
        googleReady={!!google.url}
        onBasemap={setBasemap}
        onLocate={locate}
        onClear={() => setDestination(null)}
      />
    </div>
  );
}
