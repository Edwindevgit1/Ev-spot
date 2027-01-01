import type { Map as MapLibreMap } from "maplibre-gl";
import { LoaderCircle, ZapOff } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { cn } from "../../../lib/utils";
import { notify } from "../../../lib/notify";
import { parseApiError } from "../../../utils/apiError";
import { useAppSelector } from "../../../hooks/reduxHooks";
import { listCars, type Car } from "../../car/services/car.service";
import { activeCarOf, readSelectedCarId, saveSelectedCarId } from "../../car/utils/selectedCar";
import { AgentLauncher, AgentPanel, boundsOfPositions, useActiveRecommendations, useAgent, withRecommendations, type AgentMapLink } from "../../agent";
import { UserSidebar } from "../../user";
import { CarChip } from "../components/CarChip";
import { BookingDialog } from "../../booking/components/BookingDialog";
import { MapCanvas } from "../components/MapCanvas";
import { MapControls, MapModeToggle } from "../components/MapControls";
import { MapPanel } from "../components/MapPanel";
import { MapSearch } from "../components/MapSearch";
import { TripStart } from "../components/TripStart";
import { NearestChargers } from "../components/NearestChargers";
import { nearestChargers } from "../lib/nearest";
import { readSavedStart, saveStart } from "../utils/savedStart";
import { StationCard } from "../components/StationCard";
import { WalkInCard } from "../../walkin/components/WalkInCard";
import { WalkInRequestDialog } from "../../walkin/components/WalkInRequestDialog";
import { cancelWalkIn, listWalkIns, payWalkIn } from "../../walkin/services/walkIn.service";
import { BookingMapCard } from "../../booking/components/BookingMapCard";
import { activeBookingOf, getBookings, payBooking, type Booking } from "../../booking/services/booking.service";
import { getWallet } from "../../wallet/services/wallet.service";
import type { WalkIn } from "../../walkin/constants/walkIn.types";
import { useRoute } from "../hooks/useRoute";
import { useFavorites } from "../hooks/useFavorites";
import { useGeolocation } from "../../../lib/map/useGeolocation";
import { useGoogleTiles } from "../hooks/useGoogleTiles";
import { useResolvedTheme } from "../../../lib/map/useResolvedTheme";
import { useStations } from "../hooks/useStations";
import { useOwnStations } from "../hooks/useOwnStations";
import { distanceMeters, formatDistance, formatDuration } from "../../../lib/map/geo";
import { googleMapsDirectionsToUrl } from "../services/googleTiles.service";
import type { Basemap, FocusRequest, LatLng, MapMode, Place, Station, TravelMode, Viewport } from "../../../lib/map/map.types";

/** Below this zoom an empty result is expected (the whole world is on screen), so no "none here" message. */
const EMPTY_NOTE_MIN_ZOOM = 6;

/** Whether the map shows only chargers that fit the car in use. */
const ONLY_MATCHING_KEY = "ev_only_matching";

/** Signed-in home: the map fills the screen, with the dock, search, view switch and controls floating above it. */
export default function MapHome() {
  const { status, current, locate, locateTick } = useGeolocation();
  const theme = useResolvedTheme();
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const [mode, setMode] = useState<MapMode>("2d");
  const [basemap, setBasemap] = useState<Basemap>("default");
  const [destination, setDestination] = useState<LatLng | null>(null);
  /** Where the trip starts when the driver typed one in; null means their current location. */
  const userId = useAppSelector((s) => s.auth.user?.id ?? "");
  const [start, setStart] = useState<Place | null>(() => readSavedStart(userId));
  useEffect(() => saveStart(userId, start), [userId, start]);
  /** The charger whose distance the driver asked for ("Get distance"), so its card shows the trip length. */
  const [distanceFor, setDistanceFor] = useState<string | null>(null);
  /** The next tap on the map sets the trip's start instead of a destination. */
  const [pickingStart, setPickingStart] = useState(false);
  /** The "Nearest chargers" list is open. */
  const [nearestOpen, setNearestOpen] = useState(false);
  const [viewport, setViewport] = useState<Viewport | null>(null);
  const [focus, setFocus] = useState<FocusRequest | null>(null);
  const [selected, setSelected] = useState<Station | null>(null);
  /** The station whose booking dialog is open. */
  const [bookingStation, setBookingStation] = useState<Station | null>(null);
  /** The station the driver is asking for a charger without a booking. */
  const [walkInStation, setWalkInStation] = useState<Station | null>(null);
  /** The driver's walk-in: in progress, or over until the driver closes its card. */
  const [walkIn, setWalkIn] = useState<WalkIn | null>(null);

  const google = useGoogleTiles(basemap === "google");
  const [travelMode, setTravelMode] = useState<TravelMode>("driving");
  /** The point trips start from: the chosen start, otherwise the driver's current location. */
  const origin = useMemo<LatLng | null>(() => start?.position ?? current?.position ?? null, [start, current]);
  const { route, loading, error } = useRoute(origin, destination, travelMode);
  const isDriver = useAppSelector((s) => s.auth.user?.role === "user");
  const isOwner = useAppSelector((s) => s.auth.user?.role === "owner");
  // An owner's map shows only their own stations. Everyone else sees the stations in the area on screen.
  const areaStations = useStations(isOwner ? null : viewport);
  const ownStations = useOwnStations(isOwner);
  const { stations, status: stationsStatus } = isOwner ? ownStations : areaStations;
  const [cars, setCars] = useState<Car[] | null>(null);

  /**
   * The driver's walk-in, read when the map opens and when they press Refresh. Nothing is re-read on a timer: a change
   * the station made shows once the driver refreshes or reopens the map.
   */
  const refreshWalkIn = useCallback(() => {
    listWalkIns()
      .then((list) => setWalkIn((prev) => (prev ? (list.find((w) => w.id === prev.id) ?? prev) : (list.find((w) => w.active) ?? null))))
      .catch(() => {
        // Without it the card simply does not show; the driver can still ask for a charger.
      });
  }, []);
  useEffect(() => {
    if (isDriver) refreshWalkIn();
  }, [isDriver, refreshWalkIn]);

  /**
   * A walk-in request the driver approved in the chat was sent: read the driver's walk-ins and show that one on the map's walk-in
   * card (the card they already use). It is only "requested": the owner has not accepted it. A failed read changes nothing: the
   * card shows when the driver refreshes or reopens the map.
   */
  const showRequestedWalkIn = useCallback(({ walkInId }: { walkInId: string }) => {
    listWalkIns()
      .then((list) => {
        const made = list.find((w) => w.id === walkInId);
        if (made) setWalkIn(made);
      })
      .catch(() => {
        // Without it the card does not show yet; the driver can refresh or reopen the map.
      });
  }, []);

  /** The driver's booking that needs them most, read the same way: on open and on Refresh. */
  const [booking, setBooking] = useState<Booking | null>(null);
  const [bookingBalance, setBookingBalance] = useState<number | null>(null);
  const refreshBooking = useCallback(() => {
    getBookings()
      .then((list) => setBooking((prev) => (prev ? (list.find((b) => b.id === prev.id) ?? prev) : activeBookingOf(list))))
      .catch(() => {
        // Without it the card simply does not show.
      });
  }, []);
  useEffect(() => {
    if (isDriver) refreshBooking();
  }, [isDriver, refreshBooking]);
  const bookingAwaitingPayment = booking?.status === "awaiting_payment";
  const walkInAwaitingPayment = walkIn?.status === "awaiting_payment";
  useEffect(() => {
    if (!walkInAwaitingPayment) return;
    getWallet()
      .then((w) => setBookingBalance(w.balancePaise))
      .catch(() => undefined);
  }, [walkInAwaitingPayment]);
  useEffect(() => {
    if (!bookingAwaitingPayment) return;
    getWallet()
      .then((w) => setBookingBalance(w.balancePaise))
      .catch(() => undefined);
  }, [bookingAwaitingPayment]);

  const payBookingNow = useCallback(
    async (shownPaise: number) => {
      if (!booking) return;
      try {
        // The amount shown on the card is the amount confirmed: if the station corrected the energy meanwhile, nothing is taken.
        await payBooking(booking.id, shownPaise);
        setBooking(null);
        setBookingBalance((cur) => (cur === null ? cur : cur - shownPaise));
        notify.success("Payment received. Your charging session is complete.");
      } catch (e) {
        const parsed = parseApiError(e);
        notify.error(parsed.code === "AMOUNT_CHANGED" ? "The station corrected the energy, so the amount has changed. Check the new amount and pay again." : parsed.message);
        // A conflict means the card is out of date (amount corrected, being processed, paid or written off): read it again.
        if (parsed.status === 409) refreshBooking();
        getWallet()
          .then((w) => setBookingBalance(w.balancePaise))
          .catch(() => undefined);
      }
    },
    [booking, refreshBooking],
  );

  const payNow = useCallback(
    async (shownPaise: number) => {
      if (!walkIn) return;
      try {
        await payWalkIn(walkIn.id, shownPaise);
        setWalkIn(null);
        notify.success("Paid. Charging session complete.");
      } catch (e) {
        const parsed = parseApiError(e);
        notify.error(parsed.code === "AMOUNT_CHANGED" ? "The station corrected the energy, so the amount has changed. Check the new amount and pay again." : parsed.message);
        if (parsed.status === 409) refreshWalkIn();
      }
    },
    [walkIn, refreshWalkIn],
  );

  const cancelNow = useCallback(async () => {
    if (!walkIn) return;
    try {
      setWalkIn(await cancelWalkIn(walkIn.id));
      notify.info("Walk-in cancelled. Nothing was charged.");
    } catch (e) {
      notify.error(parseApiError(e).message);
    }
  }, [walkIn]);
  const [selectedCarId, setSelectedCarId] = useState<string | null>(readSelectedCarId);
  const [onlyMatching, setOnlyMatchingState] = useState(() => {
    try {
      return localStorage.getItem(ONLY_MATCHING_KEY) === "1";
    } catch {
      return false;
    }
  });
  /** Remembers the choice, so it is still on after a refresh. */
  const setOnlyMatching = useCallback((on: boolean) => {
    setOnlyMatchingState(on);
    try {
      localStorage.setItem(ONLY_MATCHING_KEY, on ? "1" : "0");
    } catch {
      /* storage blocked: the choice lasts for this visit only */
    }
  }, []);

  // Cars belong to drivers only. Station owners and admins get the plain map.
  const favorites = useFavorites(isDriver);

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
    saveSelectedCarId(id);
  }, []);

  /** The car in use: the saved choice if it still exists, otherwise the first car. */
  const activeCar = useMemo(() => activeCarOf(cars, selectedCarId), [cars, selectedCarId]);
  /** With "only chargers that fit" on, the map shows stations that have the car's connector. */
  const shownStations = useMemo(
    () => (activeCar && onlyMatching ? stations.filter((s) => s.connectors?.some((c) => c.type === activeCar.connectorType)) : stations),
    [stations, activeCar, onlyMatching],
  );

  /**
   * What the charging assistant is told with each new message: the car in use, where the driver is (the start they picked, otherwise the device's position), and the selected station
   * (null when none: the assistant forgets an earlier one). It is read when a message is written and kept with that message.
   */
  const agentContext = useMemo(
    () => ({
      selectedCarId: activeCar?.id ?? null,
      location: start ? { lat: start.position[0], lng: start.position[1] } : current ? { lat: current.position[0], lng: current.position[1], accuracyM: current.accuracy } : null,
      selectedStationId: selected?.id ?? null,
    }),
    [activeCar?.id, start, current, selected?.id],
  );
  // A booking request the driver approved in the chat was made, or a walk-in request was sent: show it on the map's card.
  const agent = useAgent({ context: agentContext, onBookingCreated: refreshBooking, onWalkInRequested: showRequestedWalkIn });
  /** The side panel is open on a large screen: the map's right-hand controls make room for it. */
  const agentShift = isDriver && agent.isOpen;

  /**
   * The assistant's current suggestions, drawn on this same map. They come from the agent's latest unexpired station list and
   * are merged into the station layer by id (one marker per station), so ordinary refreshes of the loaded stations never
   * remove them and a newer list or an expiry removes them.
   */
  const recommendations = useActiveRecommendations(agent.currentResults);
  const mapStations = useMemo(() => withRecommendations(shownStations, recommendations.items), [shownStations, recommendations.items]);

  const stationsById = useMemo(() => new Map(stations.map((s) => [s.id, s])), [stations]);
  /** The chargers closest to where the trip starts (the picked start, otherwise the driver), from the chargers loaded on the map. */
  const nearest = useMemo(() => (origin ? nearestChargers(stations, origin, distanceMeters) : []), [stations, origin]);
  /** Opens the list and centres the map on that point, so the chargers around them are loaded. */
  const openNearest = useCallback(() => {
    setNearestOpen(true);
    if (origin) setFocus((f) => ({ tick: (f?.tick ?? 0) + 1, position: origin, zoom: 13 }));
    else locate();
  }, [origin, locate]);
  /** A tapped pin: the loaded station (full details) first, then a suggested one the map has not loaded. */
  /** A charger picked from the search: shown selected, with the trip to it drawn and its distance on the card. */
  const chooseStation = useCallback(
    (picked: Station) => {
      const station = stationsById.get(picked.id) ?? picked;
      setSelected(station);
      setDestination(station.position);
      setFocus((f) => ({ tick: (f?.tick ?? 0) + 1, position: station.position, zoom: 15 }));
    },
    [stationsById],
  );
  const selectStation = useCallback(
    (id: string) => setSelected((cur) => stationsById.get(id) ?? recommendations.byId.get(id)?.station ?? (cur?.id === id ? cur : null)),
    [stationsById, recommendations.byId],
  );
  /**
   * The selected station with the most detail there is: once the map has loaded it, the loaded one replaces a suggestion's
   * partial copy (which has no connector list, so booking and walk-in wait for it).
   */
  const activeStation = useMemo(() => (selected ? (stationsById.get(selected.id) ?? selected) : null), [selected, stationsById]);
  const detailsPartial = !!activeStation && !stationsById.has(activeStation.id) && recommendations.byId.get(activeStation.id)?.station === activeStation;
  /** The trip distance is shown on the selected charger's card once the driver asked for it, and only while the trip is to that charger. */
  const distanceShown = !!activeStation && distanceFor === activeStation.id && !!destination && destination[0] === activeStation.position[0] && destination[1] === activeStation.position[1];
  const distanceText = !origin
    ? "Share your location or pick a start to see the distance."
    : route
      ? `${formatDistance(route.distanceMeters)} · ${formatDuration(route.durationSeconds)} from the start`
      : (error ?? undefined);

  /** On a phone the chat is a sheet over the map: pick something there and the sheet gets out of the way (it keeps its state). */
  const closeAgent = agent.close;
  const makeRoomForMap = useCallback(() => {
    if (!window.matchMedia("(min-width: 1024px)").matches) closeAgent();
  }, [closeAgent]);
  const agentMapLink = useMemo<AgentMapLink>(
    () => ({
      selectedStationId: selected?.id ?? null,
      onSelectStation: (id) => {
        const rec = recommendations.byId.get(id);
        const station = stationsById.get(id) ?? rec?.station;
        if (!station) return;
        setSelected(station);
        setFocus((f) => ({ tick: (f?.tick ?? 0) + 1, position: station.position, zoom: 15 }));
        makeRoomForMap();
      },
      onShowAll: () => {
        const positions = recommendations.items.map((r) => r.station.position);
        if (positions.length === 0) return;
        const bounds = boundsOfPositions(positions);
        setFocus((f) => ({ tick: (f?.tick ?? 0) + 1, position: positions[0]!, bounds: bounds ?? undefined, zoom: 15 }));
        makeRoomForMap();
      },
    }),
    [selected?.id, recommendations, stationsById, makeRoomForMap],
  );

  /** A tap on empty map first dismisses an open station. Otherwise it picks a destination, but not once the driver has picked a start. */
  const onMapClick = useCallback(
    (p: LatLng) => {
      // With no position from the device there is no trip to draw until there is a start, so a plain tap sets it.
      const needsStart = isDriver && !selected && !start && !current;
      if (pickingStart || needsStart) {
        setStart({ id: `map-${p[0]},${p[1]}`, label: `Point on map (${p[0].toFixed(5)}, ${p[1].toFixed(5)})`, position: p });
        // A destination tapped earlier would otherwise be routed to from the new start.
        if (!selected) setDestination(null);
        setPickingStart(false);
        return;
      }
      if (selected) setSelected(null);
      else if (!start) setDestination(p);
    },
    [selected, pickingStart, isDriver, start, current],
  );

  const goTo = useCallback((place: Place) => setFocus((f) => ({ tick: (f?.tick ?? 0) + 1, position: place.position, bounds: place.bounds, zoom: place.zoom })), []);

  const stationNote =
    stationsStatus === "loading"
      ? "Loading stations…"
      : stationsStatus === "unavailable"
        ? "Charging stations could not be loaded."
        : stationsStatus === "ready" && activeCar && onlyMatching && stations.length > 0 && shownStations.length === 0
          ? `No ${activeCar.connectorType} chargers in this area.`
          : isOwner && stationsStatus === "ready" && stations.length === 0
            ? "You have no stations yet. Add one from Profile, My stations."
            : stationsStatus === "ready" && stations.length === 0 && (viewport?.zoom ?? 0) >= EMPTY_NOTE_MIN_ZOOM
              ? "No charging stations in this area yet."
              : null;

  return (
    <div className="relative h-dvh overflow-hidden bg-bg text-ink" data-agent-open={agentShift || undefined}>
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
          stations={mapStations}
          suggested={recommendations.positions}
          selectedStationId={selected?.id ?? null}
          focus={focus}
          onMapReady={setMap}
          onMapClick={onMapClick}
          picking={pickingStart}
          start={start?.position ?? null}
          onSelectStation={selectStation}
          onViewportChange={setViewport}
        />
      </div>

      <UserSidebar />

      <MapSearch
        onSelect={goTo}
        currentPosition={isDriver ? (current?.position ?? null) : null}
        geoStatus={status}
        stations={stations}
        onSelectStation={chooseStation}
        className={cn("absolute left-16 right-3 top-3 z-30 md:left-24 md:right-auto md:top-4 md:w-[26rem]", agentShift && "lg:w-[min(26rem,calc(100vw-40rem))]")}
      />
      <div className={cn("absolute right-3 top-[3.75rem] z-10 transition-[right] motion-reduce:transition-none md:right-4 md:top-4", agentShift && "lg:right-[25.5rem]")}>
        <MapModeToggle mode={mode} onChange={setMode} />
      </div>
      <div
        className={cn(
          "absolute right-3 top-[7rem] z-10 transition-[right] motion-reduce:transition-none md:right-4 md:top-1/2 md:-translate-y-1/2",
          // On a phone the driver's trip start card spans the width: the controls sit below it.
          isDriver && "max-md:top-[11.75rem]",
          agentShift && "lg:right-[25.5rem]",
        )}
      >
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
      {isDriver && (
        <TripStart
          start={start}
          onChange={setStart}
          currentPosition={current?.position ?? null}
          geoStatus={status}
          picking={pickingStart}
          onPickOnMap={() => setPickingStart(true)}
          onCancelPick={() => setPickingStart(false)}
          className="absolute left-3 right-3 top-[6.5rem] z-20 w-auto md:left-24 md:right-auto md:top-[7.25rem] md:w-[26rem]"
        />
      )}
      {stationNote && (
        <p
          role="status"
          className={cn(
            "absolute left-3 top-[6.5rem] z-10 md:left-24 md:top-[7.25rem] flex h-9 items-center gap-2 rounded-full border border-line bg-surface/90 px-3.5 text-xs text-ink-secondary shadow-[var(--shadow-subtle)] backdrop-blur",
            // Below the driver's trip start card, which starts at the same height.
            isDriver && "top-[11.75rem] md:top-[12.5rem]",
          )}
        >
          {stationsStatus === "loading" ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden /> : <ZapOff className="size-3.5" aria-hidden />}
          {stationNote}
        </p>
      )}

      {walkInStation && (
        <WalkInRequestDialog
          station={walkInStation}
          cars={cars ?? []}
          initialCarId={activeCar?.id ?? null}
          onClose={() => setWalkInStation(null)}
          onRequested={(w) => {
            setWalkIn(w);
            setWalkInStation(null);
            // Show the walk to the station on the map as well.
            setDestination(walkInStation.position);
            setTravelMode("walking");
          }}
        />
      )}
      {bookingStation && <BookingDialog station={bookingStation} onClose={() => setBookingStation(null)} onBooked={() => setBookingStation(null)} />}

      {isDriver && <AgentPanel agent={agent} mapLink={agentMapLink} />}

      <MapPanel
        geoStatus={status}
        origin={origin}
        destination={destination}
        route={route}
        routeLoading={loading}
        routeError={error}
        basemap={basemap}
        googleReady={!!google.url}
        travelMode={travelMode}
        onTravelMode={setTravelMode}
        onBasemap={setBasemap}
        onLocate={locate}
        onClear={() => setDestination(null)}
        agentOpen={agentShift}
        trailing={isDriver ? <AgentLauncher open={agent.isOpen} onToggle={agent.toggle} /> : undefined}
        onNearest={isDriver ? openNearest : undefined}
        nearestActive={nearestOpen}
        above={
          <>
            {isDriver && nearestOpen && (
              <NearestChargers
                list={nearest}
                origin={origin}
                geoStatus={status}
                loading={stationsStatus === "loading"}
                onPick={(station) => {
                  setNearestOpen(false);
                  chooseStation(station);
                }}
                onClose={() => setNearestOpen(false)}
              />
            )}
            {activeStation && (
              <StationCard
                station={activeStation}
                directionsUrl={googleMapsDirectionsToUrl(activeStation.position, origin)}
                distanceLabel={distanceShown ? distanceText : undefined}
                distanceLoading={distanceShown && loading && !route}
                onGetDistance={() => {
                  setDistanceFor(activeStation.id);
                  setDestination(activeStation.position);
                }}
                onClose={() => setSelected(null)}
                onBook={isDriver && !detailsPartial ? () => setBookingStation(activeStation) : undefined}
                onWalk={isDriver && !detailsPartial ? () => setWalkInStation(activeStation) : undefined}
                isFavorite={favorites.isFavorite(activeStation.id)}
                onToggleFavorite={isDriver ? () => favorites.toggleFavorite(activeStation.id) : undefined}
                favoriteSaving={favorites.saving}
              />
            )}
            {booking && <BookingMapCard booking={booking} onPay={payBookingNow} onRefresh={refreshBooking} onDismiss={() => setBooking(null)} balancePaise={bookingBalance} />}
            {walkIn && <WalkInCard walkIn={walkIn} balancePaise={bookingBalance} onPay={payNow} onCancel={cancelNow} onRefresh={refreshWalkIn} onDismiss={() => setWalkIn(null)} />}
          </>
        }
      />
    </div>
  );
}
