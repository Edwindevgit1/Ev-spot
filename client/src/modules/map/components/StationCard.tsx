import { Footprints, MapPin, Navigation, Ruler, Star, X, Zap } from "lucide-react";
import { buttonVariants } from "../../../components/ui/button-variants";
import { Card } from "../../../components/ui/card";
import { StatusBadge } from "../../../components/ui/status-badge";
import { cn } from "../../../lib/utils";
import type { Station } from "../../../lib/map/map.types";

interface Props {
  station: Station;
  /** Opens driving directions to the station in Google Maps, from the chosen start. */
  directionsUrl: string;
  /** The trip distance from the start to the station, once the driver asked for it (e.g. "12.3 km · 25 min from start"). */
  distanceLabel?: string;
  /** True while the trip distance is being worked out. */
  distanceLoading?: boolean;
  /** Works out the distance from the start to this station. Leaves out the button when absent. */
  onGetDistance?: () => void;
  onClose: () => void;
  /** Drivers only: opens the booking dialog for this station. */
  onBook?: () => void;
  /** Drivers only: whether this station is saved. Shown on the favorite button. */
  isFavorite?: boolean;
  /** Drivers only: saves or removes the station from favorites. Leaves out the button when absent. */
  onToggleFavorite?: () => void;
  /** Drivers only: true while a favorite change is being saved. Disables the button. */
  favoriteSaving?: boolean;
  /** Plans a walk from the driver to this station. Leaves out the button when absent. */
  onWalk?: () => void;
}

/** What a driver needs from a tapped pin: name, status, where it is and how to get there. */
export function StationCard({
  station,
  directionsUrl,
  distanceLabel,
  distanceLoading = false,
  onGetDistance,
  onClose,
  onBook,
  isFavorite = false,
  onToggleFavorite,
  favoriteSaving = false,
  onWalk,
}: Props) {
  return (
    <Card className="pointer-events-auto grid w-full max-w-sm gap-3 !p-4 backdrop-blur" aria-label={`Charging station ${station.name}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow">Charging station{station.code ? ` · ${station.code}` : ""}</p>
          <h2 className="truncate text-lg font-semibold">{station.name}</h2>
        </div>
        <button type="button" onClick={onClose} aria-label="Close station" className="focus-ring grid size-9 shrink-0 place-items-center rounded-full hover:bg-surface-hover">
          <X className="size-4" />
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={station.status} />
        {station.tariffPaisePerKwh !== undefined && (
          <span className="inline-flex items-center rounded-full border border-line px-2.5 py-1 text-xs font-semibold text-ink-secondary">₹{station.tariffPaisePerKwh / 100}/kWh</span>
        )}
        {station.connectors?.map((c, i) => (
          <span key={`${c.type}-${i}`} className="inline-flex items-center gap-1 rounded-full border border-line px-2.5 py-1 font-mono text-xs text-ink-secondary">
            <Zap className="size-3" aria-hidden />
            {c.type}
            {c.powerKw ? ` · ${c.powerKw} kW` : ""}
          </span>
        ))}
      </div>

      {station.address && (
        <p className="flex items-start gap-2 text-sm text-ink-secondary">
          <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden /> {station.address}
        </p>
      )}

      {station.status === "offline" && (onBook || onWalk) && <p className="text-sm font-semibold text-offline">This station is offline.</p>}
      {onBook && station.status !== "offline" && (
        <button type="button" onClick={onBook} className={buttonVariants({ variant: "primary", size: "sm" }) + " justify-self-start"}>
          Book a slot
        </button>
      )}
      {station.status === "busy" && onWalk && <p className="text-sm text-ink-secondary">Walk-ins are closed while this station is busy.</p>}
      {onWalk && station.status === "available" && (
        <button type="button" onClick={onWalk} className={buttonVariants({ variant: "outline", size: "sm" }) + " justify-self-start"}>
          <Footprints className="size-3.5" aria-hidden /> Walk here
        </button>
      )}
      {onToggleFavorite && (
        <button type="button" onClick={onToggleFavorite} disabled={favoriteSaving} className={buttonVariants({ variant: "outline", size: "sm" }) + " justify-self-start"}>
          <Star className={cn("size-3.5", isFavorite && "fill-current")} aria-hidden />
          {isFavorite ? "Remove from favorites" : "Add to favorites"}
        </button>
      )}
      {onGetDistance && (
        <div className="grid justify-items-start gap-1">
          <button type="button" onClick={onGetDistance} className={buttonVariants({ variant: "outline", size: "sm" }) + " justify-self-start"}>
            <Ruler className="size-3.5" aria-hidden /> Get distance
          </button>
          {distanceLoading && <p className="text-sm text-ink-secondary">Finding distance…</p>}
          {!distanceLoading && distanceLabel && <p className="text-sm font-semibold">{distanceLabel}</p>}
        </div>
      )}
      <a href={directionsUrl} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "outline", size: "sm" }) + " justify-self-start"}>
        <Navigation className="size-3.5" aria-hidden /> Get directions
      </a>
    </Card>
  );
}
