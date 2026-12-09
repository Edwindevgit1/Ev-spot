import type { Map as MapLibreMap } from "maplibre-gl";
import { LoaderCircle, ZapOff } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useAppSelector } from "../../../hooks/reduxHooks";
import { listCars, type Car } from "../../car/services/car.service";
import { UserSidebar } from "../../user";
import { CarChip } from "../components/CarChip";
import { BookingDialog } from "../../booking/components/BookingDialog";
import { MapCanvas } from "../components/MapCanvas";
import { MapControls, MapModeToggle } from "../components/MapControls";
import { MapPanel } from "../components/MapPanel";
import { MapSearch } from "../components/MapSearch";
import { StationCard } from "../components/StationCard";
import { useDrivingRoute } from "../hooks/useDrivingRoute";
import { useGeolocation } from "../hooks/useGeolocation";
import { useGoogleTiles } from "../hooks/useGoogleTiles";
import { useResolvedTheme } from "../hooks/useResolvedTheme";
import { useStations } from "../hooks/useStations";
import { googleMapsDirectionsToUrl } from "../services/googleTiles.service";
import type { Basemap, FocusRequest, LatLng, MapMode, Place, Station, Viewport } from "../types/map.types";

/** Below this zoom an empty result is expected (the whole world is on screen), so no "none here" message. */
const EMPTY_NOTE_MIN_ZOOM = 6;

/** The car the driver last picked on the map. */
const SELECTED_CAR_KEY = "ev_selected_car";

/** Signed-in home: the map fills the screen, with the dock, search, view switch and controls floating above it. */
export default function MapHome() {
  const { status, current, locate, locateTick } = useGeolocation();
  const theme = useResolvedTheme();
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const [mode, setMode] = useState<MapMode>("2d");
  const [basemap, setBasemap] = useState<Basemap>("default");
  const [destination, setDestination] = useState<LatLng | null>(null);
  const [viewport, setViewport] = useState<Viewport | null>(null);
  const [focus, setFocus] = useState<FocusRequest | null>(null);
  const [selected, setSelected] = useState<Station | null>(null);
  /** The station whose booking dialog is open. */
  const [bookingStation, setBookingStation] = useState<Station | null>(null);

  const google = useGoogleTiles(basemap === "google");
  const { route, loading, error } = useDrivingRoute(current?.position ?? null, destination);
  const { stations, status: stationsStatus } = useStations(viewport);

  const [cars, setCars] = useState<Car[] | null>(null);
  const [selectedCarId, setSelectedCarId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(SELECTED_CAR_KEY);
    } catch {
      return null;
    }
  });
  const [onlyMatching, setOnlyMatching] = useState(false);

  // Cars belong to drivers only. Station owners and admins get the plain map.
  const isDriver = useAppSelector((s) => s.auth.user?.role === "user");

  useEffect(() => {
    if (!isDriver) return;
    let cancelled = false;
    listCars()
      .then((list) => !cancelled && setCars(list))
      .catch(() => !cancelled && setCars([]));
    return () => {
      cancelled = true;
    };
  }, [isDriver]);

  const pickCar = useCallback((id: string) => {
    setSelectedCarId(id);
    try {
      localStorage.setItem(SELECTED_CAR_KEY, id);
    } catch {
      /* storage blocked: the choice lasts for this visit only */
    }
  }, []);

  /** The car in use: the saved choice if it still exists, otherwise the first car. */
  const activeCar = useMemo(() => cars?.find((c) => c.id === selectedCarId) ?? cars?.[0] ?? null, [cars, selectedCarId]);
  /** With "only chargers that fit" on, the map shows stations that have the car's connector. */
  const shownStations = useMemo(
    () => (activeCar && onlyMatching ? stations.filter((s) => s.connectors?.some((c) => c.type === activeCar.connectorType)) : stations),
    [stations, activeCar, onlyMatching],
  );

  const stationsById = useMemo(() => new Map(stations.map((s) => [s.id, s])), [stations]);
  const selectStation = useCallback((id: string) => setSelected((cur) => stationsById.get(id) ?? (cur?.id === id ? cur : null)), [stationsById]);

  /** A tap on empty map first dismisses an open station; only then does it pick a destination. */
  const onMapClick = useCallback((p: LatLng) => (selected ? setSelected(null) : setDestination(p)), [selected]);

  const goTo = useCallback((place: Place) => setFocus((f) => ({ tick: (f?.tick ?? 0) + 1, position: place.position, bounds: place.bounds, zoom: place.zoom })), []);

  const stationNote =
    stationsStatus === "loading"
      ? "Loading stations…"
      : stationsStatus === "unavailable"
        ? "Charging stations could not be loaded."
        : stationsStatus === "ready" && activeCar && onlyMatching && stations.length > 0 && shownStations.length === 0
          ? `No ${activeCar.connectorType} chargers in this area.`
          : stationsStatus === "ready" && stations.length === 0 && (viewport?.zoom ?? 0) >= EMPTY_NOTE_MIN_ZOOM
            ? "No charging stations in this area yet."
            : null;

  return (
    <div className="relative h-dvh overflow-hidden bg-bg text-ink">
      {/* isolate keeps the map's internal z-indexes below the dock and panels. */}
      <div className="absolute inset-0 isolate z-0">
        <MapCanvas
          mode={mode}
          theme={theme}
          basemap={basemap}
          googleTileUrl={google.url}
          user={current}
          locateTick={locateTick}
          destination={destination}
          route={route}
          stations={shownStations}
          selectedStationId={selected?.id ?? null}
          focus={focus}
          onMapReady={setMap}
          onMapClick={onMapClick}
          onSelectStation={selectStation}
          onViewportChange={setViewport}
        />
      </div>

      <UserSidebar />

      <MapSearch onSelect={goTo} className="absolute left-16 right-3 top-3 z-20 md:left-24 md:right-auto md:top-4 md:w-[26rem]" />
      <div className="absolute right-3 top-[3.75rem] z-10 md:right-4 md:top-4">
        <MapModeToggle mode={mode} onChange={setMode} />
      </div>
      <div className="absolute right-3 top-[7rem] z-10 md:right-4 md:top-1/2 md:-translate-y-1/2">
        <MapControls map={map} mode={mode} />
      </div>
      {isDriver && (
        <CarChip
          cars={cars}
          selectedId={activeCar?.id ?? null}
          onSelect={pickCar}
          onlyMatching={onlyMatching}
          onOnlyMatching={setOnlyMatching}
          className="absolute left-3 top-[3.75rem] z-20 md:left-24 md:top-[4.5rem]"
        />
      )}
      {stationNote && (
        <p
          role="status"
          className="absolute left-3 top-[6.5rem] z-10 md:left-24 md:top-[7.25rem] flex h-9 items-center gap-2 rounded-full border border-line bg-surface/90 px-3.5 text-xs text-ink-secondary shadow-[var(--shadow-subtle)] backdrop-blur"
        >
          {stationsStatus === "loading" ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> : <ZapOff className="size-3.5" aria-hidden />}
          {stationNote}
        </p>
      )}

      {bookingStation && <BookingDialog station={bookingStation} onClose={() => setBookingStation(null)} onBooked={() => setBookingStation(null)} />}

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
        above={
          selected && (
            <StationCard
              station={selected}
              directionsUrl={googleMapsDirectionsToUrl(selected.position, current?.position)}
              onClose={() => setSelected(null)}
              onBook={isDriver ? () => setBookingStation(selected) : undefined}
            />
          )
        }
      />
    </div>
  );
}
