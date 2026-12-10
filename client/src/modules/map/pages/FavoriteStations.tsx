import { LoaderCircle, MapPin, Navigation, Star, Zap } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, Navigate } from "react-router";
import { buttonVariants } from "../../../components/ui/button-variants";
import { Card } from "../../../components/ui/card";
import { PageHeading } from "../../../components/ui/page-heading";
import { StatusBadge } from "../../../components/ui/status-badge";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { useAppSelector } from "../../../hooks/reduxHooks";
import { notify } from "../../../lib/notify";
import { googleMapsDirectionsToUrl } from "../services/googleTiles.service";
import { listFavorites, removeFavoriteStation } from "../services/favorites.service";
import type { Station } from "../types/map.types";

type LoadStatus = "loading" | "ready" | "unavailable";

/** A driver's saved stations, with directions and a way to remove each one. Drivers only. */
export default function FavoriteStations() {
  const isDriver = useAppSelector((s) => s.auth.user?.role === "user");
  const [stations, setStations] = useState<Station[]>([]);
  const [status, setStatus] = useState<LoadStatus>("loading");
  const [removingId, setRemovingId] = useState<string | null>(null);

  useEffect(() => {
    if (!isDriver) return;
    let cancelled = false;
    listFavorites()
      .then((list) => {
        if (cancelled) return;
        setStations(list.stations);
        setStatus("ready");
      })
      .catch(() => !cancelled && setStatus("unavailable"));
    return () => {
      cancelled = true;
    };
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
          : `${stations.length} saved ${stations.length === 1 ? "station" : "stations"}.`;

  return (
    <div className="grid max-w-3xl gap-6">
      <PageHeading eyebrow="Driver" title="Favorite stations" description={description} />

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
        {stations.map((s) => (
          <li key={s.id}>
            <Card className="grid gap-3 !p-4" aria-label={`Favorite station ${s.name}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  {s.code && <p className="eyebrow">{s.code}</p>}
                  <h2 className="truncate text-lg font-semibold">{s.name}</h2>
                </div>
                <StatusBadge status={s.status} />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {s.tariffPaisePerKwh !== undefined && (
                  <span className="inline-flex items-center rounded-full border border-line px-2.5 py-1 text-xs font-semibold text-ink-secondary">₹{s.tariffPaisePerKwh / 100}/kWh</span>
                )}
                {s.connectors?.map((c, i) => (
                  <span key={`${c.type}-${i}`} className="inline-flex items-center gap-1 rounded-full border border-line px-2.5 py-1 font-mono text-xs text-ink-secondary">
                    <Zap className="size-3" aria-hidden />
                    {c.type}
                    {c.powerKw ? ` · ${c.powerKw} kW` : ""}
                  </span>
                ))}
              </div>

              {s.address && (
                <p className="flex items-start gap-2 text-sm text-ink-secondary">
                  <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden /> {s.address}
                </p>
              )}

              <div className="flex flex-wrap gap-2">
                <a href={googleMapsDirectionsToUrl(s.position)} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "outline", size: "sm" })}>
                  <Navigation className="size-3.5" aria-hidden /> Directions
                </a>
                <button type="button" onClick={() => remove(s.id)} disabled={removingId === s.id} className={buttonVariants({ variant: "ghost", size: "sm" })}>
                  <Star className="size-3.5 fill-current" aria-hidden /> Remove from favorites
                </button>
              </div>
            </Card>
          </li>
        ))}
      </ul>
    </div>
  );
}
