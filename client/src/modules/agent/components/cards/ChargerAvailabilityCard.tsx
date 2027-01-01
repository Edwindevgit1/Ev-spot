import { CircleCheck, CircleDot, Clock, Plug } from "lucide-react";
import type { AvailabilityCard } from "../../types";
import { CardShell, Fact, Note, OwnerStatus, type Staleness } from "./CardShell";
import { formatChecked, formatPowerKw, formatTariff } from "./format";
import { ReviewWalkInButton, type WalkInRequest } from "./ReviewWalkInButton";

type Charger = AvailabilityCard["stations"][number]["chargers"][number];

/**
 * What EV Spot records about a charger. The words say "recorded", never "available": EV Spot has no live reading from the
 * charger itself. free, in_use and reserved stay three different things.
 */
const OCCUPANCY = {
  free: { label: "No session or booking recorded", Icon: CircleCheck },
  in_use: { label: "Session recorded (in use)", Icon: CircleDot },
  reserved: { label: "Booking recorded (reserved)", Icon: Clock },
} as const;

const REASON = {
  walk_in_session: "a walk-in session is recorded",
  booking_in_progress: "a booking is in progress",
  booking_slot_now: "a booking covers this time",
} as const;

function ChargerRow({ charger }: { charger: Charger }) {
  const { label, Icon } = OCCUPANCY[charger.recordedOccupancy];
  const specs = [charger.connectorType, charger.powerKw !== undefined ? formatPowerKw(charger.powerKw) : null, charger.current].filter(Boolean).join(" · ");
  return (
    <li className="grid gap-0.5 rounded-lg border border-line bg-bg px-2.5 py-1.5">
      <p className="flex flex-wrap items-center gap-x-2 break-words text-xs font-semibold">
        <span className="min-w-0 break-all">{charger.chargerId}</span>
        <span className="font-normal text-ink-secondary">{specs}</span>
      </p>
      <p className="flex items-start gap-1 text-xs">
        <Icon className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <span className="min-w-0 break-words">
          {label}
          {charger.recordedOccupancy !== "free" && charger.occupancyReason && ` (${REASON[charger.occupancyReason]})`}
        </span>
      </p>
      {charger.compatibleWithCar !== undefined && <p className="pl-[1.125rem] text-[0.6875rem] text-ink-muted">{charger.compatibleWithCar ? "Fits your car" : "Does not fit your car"}</p>}
    </li>
  );
}

/** EV Spot's recorded charger state for one or more stations, with the server's notice that it is not a live reading. */
export function ChargerAvailabilityCard({ card, staleness = "current", walkIn }: { card: AvailabilityCard; staleness?: Staleness; walkIn?: WalkInRequest }) {
  return (
    <CardShell icon={Plug} title="Charger records" subtitle="EV Spot's records, not a live reading from the charger" staleness={staleness} staleDetail="Chargers may have changed since.">
      {card.stations.map((station) => (
        <div key={station.stationId} className="grid gap-1.5">
          <p className="break-words font-semibold leading-snug">{station.name}</p>
          <dl className="grid gap-0.5">
            <Fact label="Price">{formatTariff(station.tariffPaisePerKwh)}</Fact>
          </dl>
          <OwnerStatus status={station.ownerReportedStatus} />
          {station.chargers.length === 0 ? (
            <p className="text-xs text-ink-secondary">No chargers are listed for this station.</p>
          ) : (
            <ul aria-label={`Chargers at ${station.name}`} className="grid gap-1.5">
              {station.chargers.map((c) => (
                <ChargerRow key={c.chargerId} charger={c} />
              ))}
            </ul>
          )}
          {walkIn && staleness === "current" && station.ownerReportedStatus === "available" && <ReviewWalkInButton stationId={station.stationId} stationName={station.name} request={walkIn} />}
        </div>
      ))}
      {card.stations.length === 0 && <p className="text-xs text-ink-secondary">No station records to show.</p>}
      {card.unavailableStationIds.length > 0 && (
        <Note tone="question">{card.unavailableStationIds.length === 1 ? "One station could not be checked." : `${card.unavailableStationIds.length} stations could not be checked.`}</Note>
      )}
      <Note>{card.notice}</Note>
      <p className="text-[0.6875rem] text-ink-muted">Records checked {formatChecked(card.checkedAt)}</p>
    </CardShell>
  );
}
