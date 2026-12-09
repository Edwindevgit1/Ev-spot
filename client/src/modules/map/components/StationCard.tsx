import { MapPin, Navigation, X, Zap } from "lucide-react";
import { buttonVariants } from "../../../components/ui/button-variants";
import { Card } from "../../../components/ui/card";
import { StatusBadge } from "../../../components/ui/status-badge";
import type { Station } from "../types/map.types";

interface Props {
  station: Station;
  /** Opens driving directions to the station in Google Maps. */
  directionsUrl: string;
  onClose: () => void;
  /** Drivers only: opens the booking dialog for this station. */
  onBook?: () => void;
}

/** What a driver needs from a tapped pin: name, status, where it is and how to get there. */
export function StationCard({ station, directionsUrl, onClose, onBook }: Props) {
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

      {onBook && (
        <button type="button" onClick={onBook} className={buttonVariants({ variant: "primary", size: "sm" }) + " justify-self-start"}>
          Book a slot
        </button>
      )}
      <a href={directionsUrl} target="_blank" rel="noreferrer" className={buttonVariants({ variant: "outline", size: "sm" }) + " justify-self-start"}>
        <Navigation className="size-3.5" aria-hidden /> Directions in Google Maps
      </a>
    </Card>
  );
}
