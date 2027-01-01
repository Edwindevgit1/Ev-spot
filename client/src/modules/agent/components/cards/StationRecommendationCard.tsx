import { Crosshair, MapPin, MapPinOff, Zap } from "lucide-react";
import { recommendationsFromCard } from "../../lib/recommendations";
import type { StationsCard } from "../../types";
import { cn } from "../../../../lib/utils";
import { CardShell, Fact, Note, OwnerStatus, type Staleness } from "./CardShell";
import { ReviewWalkInButton, type WalkInRequest } from "./ReviewWalkInButton";
import { formatChecked, formatKm, formatMinutes, formatPowerKw, formatTariff, plural } from "./format";

type Row = StationsCard["stations"][number];

/** How a current station card talks to the map. Absent: the card only reads (history, tests). */
export interface MapLink {
  /** The station selected on the map, from the map's own selection. */
  selectedStationId: string | null;
  onSelectStation: (stationId: string) => void;
  /** Frames every suggested station. */
  onShowAll: () => void;
}

/** One suggested station: only what the server sent for it. */
function StationRow({ row, showAvailability, mapped, link, walkIn }: { row: Row; showAvailability: boolean; mapped: boolean; link?: MapLink; walkIn?: WalkInRequest }) {
  const selected = !!link && link.selectedStationId === row.stationId;
  return (
    <li className={cn("grid gap-1 rounded-xl border bg-bg p-2.5", selected ? "border-primary ring-1 ring-primary" : "border-line")} aria-current={selected ? "true" : undefined}>
      <div className="flex items-start gap-2">
        <span className="grid size-5 shrink-0 place-items-center rounded-full bg-primary text-[0.6875rem] font-bold text-on-primary" aria-label={`Number ${row.position}`}>
          {row.position}
        </span>
        <div className="min-w-0 flex-1">
          <p className="break-words font-semibold leading-snug">{row.name}</p>
          {row.address && (
            <p className="flex items-start gap-1 break-words text-xs text-ink-secondary">
              <MapPin className="mt-0.5 size-3 shrink-0" aria-hidden />
              <span className="min-w-0">{row.address}</span>
            </p>
          )}
        </div>
      </div>
      <dl className="grid gap-0.5 pl-7">
        <Fact label="Distance">
          {formatKm(row.straightLineKm)} straight line
          {row.drivingRoute && ` · ${formatMinutes(row.drivingRoute.durationMinutes)} (${formatKm(row.drivingRoute.distanceKm)}) by road`}
        </Fact>
        <Fact label="Price">{formatTariff(row.tariffPaisePerKwh)}</Fact>
        <Fact label="Chargers that fit">
          {plural(row.compatibleChargers, "charger")}
          {row.maxCompatiblePowerKw !== undefined && ` · up to ${formatPowerKw(row.maxCompatiblePowerKw)}`}
        </Fact>
      </dl>
      {showAvailability && (
        <div className="grid gap-0.5 pl-7">
          <OwnerStatus status={row.ownerReportedStatus} />
          <p className="text-xs text-ink-secondary">
            {row.likelyAvailable
              ? "EV Spot records show a fitting charger with no session or booking."
              : row.recordedFreeCompatibleChargers === 0
                ? "EV Spot records show a session or booking on every fitting charger."
                : null}
          </p>
        </div>
      )}
      {walkIn && showAvailability && row.ownerReportedStatus !== "busy" && row.ownerReportedStatus !== "offline" && (
        <div className="pl-7">
          <ReviewWalkInButton stationId={row.stationId} stationName={row.name} request={walkIn} />
        </div>
      )}
      {link && showAvailability && (
        <div className="pl-7">
          {mapped ? (
            <button
              type="button"
              onClick={() => link.onSelectStation(row.stationId)}
              aria-pressed={selected}
              aria-label={`Show ${row.name} on the map`}
              className="focus-ring inline-flex items-center gap-1 rounded-full border border-line px-2.5 py-1 text-xs font-medium text-ink-secondary hover:bg-surface-hover hover:text-ink aria-pressed:border-primary aria-pressed:text-ink"
            >
              <MapPin className="size-3" aria-hidden /> {selected ? "Selected on map" : "Show on map"}
            </button>
          ) : (
            <p className="flex items-center gap-1 text-[0.6875rem] text-ink-muted">
              <MapPinOff className="size-3" aria-hidden /> Not shown on the map: its position is not available.
            </p>
          )}
        </div>
      )}
    </li>
  );
}

/** Stations the assistant suggests. A suggestion only: nothing here is booked, held or reserved. */
export function StationRecommendationCard({ card, staleness = "current", mapLink, walkIn }: { card: StationsCard; staleness?: Staleness; mapLink?: MapLink; walkIn?: WalkInRequest }) {
  const current = staleness === "current";
  const link = current ? mapLink : undefined; // an earlier or expired list has no pins to point at
  const mappedIds = new Set(recommendationsFromCard(card).items.map((r) => r.station.id));
  const title = card.favoritesOnly ? "Your favorite stations" : "Suggested stations";
  return (
    <CardShell
      icon={Zap}
      title={title}
      subtitle={`Suggestions only, nothing is booked · sorted by ${card.sortBy}${link ? " · numbered pins on the map" : ""}`}
      staleness={staleness}
      staleDetail="Availability may have changed."
    >
      {card.unmet && (
        <Note tone="question">
          {card.stations.length > 0 && "Nothing matched everything you asked for, so these are the closest alternatives. "}
          {card.unmet.reasons.join(" ")}
        </Note>
      )}
      {card.stations.length === 0 ? (
        <p className="text-xs text-ink-secondary">No stations to show.</p>
      ) : (
        <ol aria-label={title} className="grid gap-2">
          {card.stations.map((row) => (
            <StationRow key={row.stationId} row={row} showAvailability={current} mapped={mappedIds.has(row.stationId)} link={link} walkIn={current ? walkIn : undefined} />
          ))}
        </ol>
      )}
      {link && mappedIds.size > 0 && (
        <button
          type="button"
          onClick={link.onShowAll}
          className="focus-ring inline-flex items-center gap-1 justify-self-start rounded-full border border-line px-2.5 py-1 text-xs font-medium text-ink-secondary hover:bg-surface-hover hover:text-ink"
        >
          <Crosshair className="size-3" aria-hidden /> Show all on map
        </button>
      )}
      <Note>{card.searchScope.note}</Note>
      {current && card.availabilityNotice && <Note>{card.availabilityNotice}</Note>}
      {card.checkedAt && <p className="text-[0.6875rem] text-ink-muted">Checked {formatChecked(card.checkedAt)}</p>}
    </CardShell>
  );
}
