import { LoaderCircle, MapPin, Navigation, RefreshCw, Star, Zap } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, Navigate, useNavigate } from "react-router";
import { WalkInRequestDialog } from "../../walkin/components/WalkInRequestDialog";
import type { WalkIn } from "../../walkin/constants/walkIn.types";
import { listCars, type Car } from "../../car/services/car.service";
import { BookingDialog } from "../../booking/components/BookingDialog";
import { Button } from "../../../components/ui/button";
import { buttonVariants } from "../../../components/ui/button-variants";
import { Card } from "../../../components/ui/card";
import { PageHeading } from "../../../components/ui/page-heading";
import { StatusBadge, type ChargerStatus } from "../../../components/ui/status-badge";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { useAppSelector } from "../../../hooks/reduxHooks";
import { notify } from "../../../lib/notify";
import { cn } from "../../../lib/utils";
import { formatRupees } from "../../wallet/services/wallet.service";
import { googleMapsDirectionsToUrl } from "../services/googleTiles.service";
import { listFavorites, removeFavoriteStation } from "../services/favorites.service";
import type { Station } from "../types/map.types";

type LoadStatus = "loading" | "ready" | "unavailable";

/** What a driver can read about the station's availability right now, in words. */
const AVAILABILITY: Record<ChargerStatus, string> = {
  available: "Available now",
  busy: "Busy right now",
  offline: "Offline",
};

/** A driver's saved stations: availability and price now, details, Book now, directions, and remove. Drivers only. */
export default function FavoriteStations() {
  const isDriver = useAppSelector((s) => s.auth.user?.role === "user");
  const [stations, setStations] = useState<Station[]>([]);
  const [status, setStatus] = useState<LoadStatus>("loading");
  const [removingId, setRemovingId] = useState<string | null>(null);
  /** The station being booked right now, if any. */
  const [bookingStation, setBookingStation] = useState<Station | null>(null);
  /** The station the driver is asking for a charger at, if any. */
  const [walkInStation, setWalkInStation] = useState<Station | null>(null);
  const [cars, setCars] = useState<Car[]>([]);
  const navigate = useNavigate();

  /** Reads the list: availability and prices are as of this read. Runs on open and on Refresh. */
  const load = useCallback(() => {
    listFavorites()
      .then((list) => {
        setStations(list.stations);
        setStatus("ready");
      })
      .catch(() => setStatus((cur) => (cur === "ready" ? cur : "unavailable")));
  }, []);

  useEffect(() => {
    if (isDriver) load();
  }, [isDriver, load]);
  useEffect(() => {
    if (!isDriver) return;
    listCars()
      .then(setCars)
      .catch(() => setCars([]));
  }, [isDriver]);

  const remove = useCallback(async (stationId: string) => {
    setRemovingId(stationId);
    try {
      await removeFavoriteStation(stationId);
      setStations((cur) => cur.filter((s) => s.id !== stationId));
    } catch {
      notify.error("Could not remove this station. Try again.");
    } finally {
      setRemovingId(null);
    }
  }, []);

  // Owners and admins have no favorites. Send them to the map.
  if (!isDriver) return <Navigate to={APP_ROUTES.PUBLIC.HOME} replace />;

  const description =
    status === "loading"
      ? "Loading your favorites…"
      : status === "unavailable"
        ? "Your favorites could not be loaded. Try again shortly."
        : stations.length === 0
          ? "Stations you save from the map appear here."
          : `${stations.length} saved ${stations.length === 1 ? "station" : "stations"}. Availability and prices are as of the last refresh.`;

  return (
    <div className="grid max-w-3xl gap-6">
      <PageHeading eyebrow="Driver" title="Favorite stations" description={description} />
      <div className="flex justify-end">
        <Button variant="ghost" size="sm" onClick={load} leftIcon={<RefreshCw className="size-4" />}>
          Refresh
        </Button>
      </div>

      {status === "loading" && (
        <p className="flex items-center gap-2 text-sm text-ink-secondary">
          <LoaderCircle className="size-4 animate-spin" aria-hidden /> Loading…
        </p>
      )}

      {status === "ready" && stations.length === 0 && (
        <Card className="grid justify-items-start gap-3 !p-5">
          <p className="text-ink-secondary">No favorite stations yet. Open a station on the map and choose Add to favorites.</p>
          <Link to={APP_ROUTES.PUBLIC.HOME} className={buttonVariants({ variant: "outline", size: "sm" })}>
            Open the map
          </Link>
        </Card>
      )}

      <ul className="grid gap-4">
        {stations.map((s) => {
          return (
            <li key={s.id}>
              <Card className="grid gap-3 !p-4" aria-label={`Favorite station ${s.name}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    {s.code && <p className="eyebrow">{s.code}</p>}
                    <h2 className="truncate text-lg font-semibold">{s.name}</h2>
                  </div>
                  <StatusBadge status={s.status} />
                </div>

                <dl className="grid gap-3 rounded-xl border border-line p-3 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-ink-muted">Availability</dt>
                    <dd className="font-semibold">{AVAILABILITY[s.status]}</dd>
                  </div>
                  <div>
                    <dt className="text-ink-muted">Price</dt>
                    <dd className="font-semibold">{s.tariffPaisePerKwh !== undefined ? `${formatRupees(s.tariffPaisePerKwh)} per kWh` : "Not stated"}</dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-ink-muted">Address</dt>
                    <dd className="flex items-start gap-2">
                      <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />
                      {s.address || "Not stated"}
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-ink-muted">Chargers</dt>
                    <dd>
                      {s.connectors && s.connectors.length > 0 ? (
                        <ul className="mt-1 flex flex-wrap gap-2">
                          {s.connectors.map((c, i) => (
                            <li key={`${c.type}-${i}`} className="inline-flex items-center gap-1 rounded-full border border-line px-2.5 py-1 font-mono text-xs">
                              <Zap className="size-3" aria-hidden />
                              {c.type}
                              {c.powerKw ? ` · ${c.powerKw} kW` : ""}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        "Not stated"
                      )}
                    </dd>
                  </div>
                </dl>

                <div className="flex flex-wrap gap-2">
                  <Button variant="primary" size="sm" onClick={() => setBookingStation(s)} disabled={s.status !== "available"}>
                    Book now
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setWalkInStation(s)} disabled={s.status !== "available"}>
                    Walk in
                  </Button>
                  <a href={googleMapsDirectionsToUrl(s.position)} target="_blank" rel="noreferrer" className={cn(buttonVariants({ variant: "outline", size: "sm" }))}>
                    <Navigation className="size-3.5" aria-hidden /> Directions
                  </a>
                  <button type="button" onClick={() => remove(s.id)} disabled={removingId === s.id} className={buttonVariants({ variant: "ghost", size: "sm" })}>
                    <Star className="size-3.5 fill-current" aria-hidden /> Remove from favorites
                  </button>
                </div>
                {s.status !== "available" && <p className="text-xs text-ink-muted">Booking and walk-in open when the station is available.</p>}
              </Card>
            </li>
          );
        })}
      </ul>

      {walkInStation && (
        <WalkInRequestDialog
          station={walkInStation}
          cars={cars}
          initialCarId={cars[0]?.id ?? null}
          onClose={() => setWalkInStation(null)}
          onRequested={(_w: WalkIn) => {
            setWalkInStation(null);
            // The map shows the walk-in card and the station's route.
            navigate(APP_ROUTES.PUBLIC.HOME);
          }}
        />
      )}
      {bookingStation && <BookingDialog station={bookingStation} onClose={() => setBookingStation(null)} onBooked={() => setBookingStation(null)} />}
    </div>
  );
}
