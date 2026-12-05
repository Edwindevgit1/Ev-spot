import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { useEffect, useRef } from "react";
import { Circle, MapContainer, Marker, Polyline, TileLayer, ZoomControl, useMap, useMapEvents } from "react-leaflet";
import { DEFAULT_CENTER, DEFAULT_ZOOM, OSM_TILES, USER_ZOOM } from "../config/map.config";
import type { Basemap, DrivingRoute, LatLng, UserPosition } from "../types/map.types";

// divIcons keep us off Leaflet's default marker PNGs, which bundlers cannot resolve.
const userIcon = L.divIcon({ className: "", html: '<span class="evmap-user"></span>', iconSize: [22, 22], iconAnchor: [11, 11] });
const destIcon = L.divIcon({ className: "", html: '<span class="evmap-dest"></span>', iconSize: [28, 36], iconAnchor: [14, 34] });

// One copy of the world: no repeating maps when zoomed out, and panning stops at the edges.
const WORLD_BOUNDS = L.latLngBounds([-85, -180], [85, 180]);

interface Props {
  basemap: Basemap;
  googleTileUrl: string | null;
  user: UserPosition | null;
  locateTick: number;
  destination: LatLng | null;
  route: DrivingRoute | null;
  onPickDestination: (p: LatLng) => void;
}

/** Full-bleed Leaflet map. Sizing and stacking are the parent's job; this just fills it. */
export function MapCanvas({ basemap, googleTileUrl, user, locateTick, destination, route, onPickDestination }: Props) {
  const useGoogle = basemap === "google" && googleTileUrl;
  return (
    <MapContainer center={DEFAULT_CENTER} zoom={DEFAULT_ZOOM} zoomControl={false}
      minZoom={3}
      maxBounds={WORLD_BOUNDS}
      maxBoundsViscosity={1}
      className="size-full" aria-label="Map">
      {useGoogle ? (
        <TileLayer key="google" url={googleTileUrl} maxZoom={21} noWrap attribution="Map data &copy; Google" />
      ) : (
        <TileLayer key="osm" url={OSM_TILES.url} noWrap maxZoom={OSM_TILES.maxZoom} attribution={OSM_TILES.attribution} />
      )}
      <ZoomControl position="bottomright" />
      <FlyToUser user={user} locateTick={locateTick} />
      <FitRoute route={route} />
      <PickDestination onPick={onPickDestination} />
      {user && (
        <>
          <Circle center={user.position} radius={user.accuracy} pathOptions={{ weight: 1, color: "#01472e", fillOpacity: 0.08 }} />
          <Marker position={user.position} icon={userIcon} keyboard={false} />
        </>
      )}
      {route && <Polyline positions={route.path} pathOptions={{ color: "#01472e", weight: 6, opacity: 0.85 }} />}
      {destination && <Marker position={destination} icon={destIcon} keyboard={false} />}
    </MapContainer>
  );
}

/** Flies to the first position fix, and again whenever the locate button is pressed. */
function FlyToUser({ user, locateTick }: { user: UserPosition | null; locateTick: number }) {
  const map = useMap();
  const flewOnce = useRef(false);
  const lastTick = useRef(locateTick);
  useEffect(() => {
    if (!user) return;
    const manual = locateTick !== lastTick.current;
    lastTick.current = locateTick;
    if (flewOnce.current && !manual) return;
    flewOnce.current = true;
    map.flyTo(user.position, Math.max(map.getZoom(), USER_ZOOM), { duration: 1.2 });
  }, [user, locateTick, map]);
  return null;
}

function FitRoute({ route }: { route: DrivingRoute | null }) {
  const map = useMap();
  useEffect(() => {
    if (route) map.fitBounds(L.latLngBounds(route.path), { padding: [80, 80], maxZoom: 16 });
  }, [route, map]);
  return null;
}

function PickDestination({ onPick }: { onPick: (p: LatLng) => void }) {
  useMapEvents({ click: (e) => onPick([e.latlng.lat, e.latlng.lng]) });
  return null;
}
