import { Scale } from "lucide-react";
import type { ComparisonCard } from "../../types";
import { CardShell, Fact, Note, OwnerStatus, type Staleness } from "./CardShell";
import { formatKm, formatMinutes, formatPowerKw, formatTariff } from "./format";

type Row = ComparisonCard["stations"][number];

/** The server names which station is best at what. React only reads these ids: it ranks nothing. */
function labelsFor(stationId: string, best: ComparisonCard["best"]): string[] {
  const labels: string[] = [];
  if (best.nearest === stationId) labels.push("Nearest");
  if (best.cheapest === stationId) labels.push("Cheapest");
  if (best.fastest === stationId) labels.push("Fastest");
  if (best.nearestLikelyAvailable === stationId) labels.push("Nearest likely to have a free charger");
  return labels;
}

function ComparisonRow({ row, best, showAvailability }: { row: Row; best: ComparisonCard["best"]; showAvailability: boolean }) {
  const labels = labelsFor(row.stationId, best);
  return (
    <li className="grid gap-1 rounded-xl border border-line bg-bg p-2.5">
      <p className="break-words font-semibold leading-snug">{row.name ?? "Station name unavailable"}</p>
      {labels.length > 0 && (
        <ul aria-label="Best at" className="flex flex-wrap gap-1">
          {labels.map((l) => (
            <li key={l} className="rounded-full bg-accent-tint px-2 py-0.5 text-[0.6875rem] font-semibold">
              {l}
            </li>
          ))}
        </ul>
      )}
      {row.comparable ? (
        <>
          <dl className="grid gap-0.5">
            <Fact label="Distance">
              {formatKm(row.straightLineKm)} straight line
              {row.drivingRoute && ` · ${formatMinutes(row.drivingRoute.durationMinutes)} (${formatKm(row.drivingRoute.distanceKm)}) by road`}
            </Fact>
            <Fact label="Price">{formatTariff(row.tariffPaisePerKwh)}</Fact>
            {row.maxCompatiblePowerKw !== undefined && <Fact label="Power">up to {formatPowerKw(row.maxCompatiblePowerKw)}</Fact>}
          </dl>
          {showAvailability && <OwnerStatus status={row.ownerReportedStatus} />}
        </>
      ) : (
        <>
          <p className="text-xs text-ink-secondary">Not compared: {row.note}</p>
          {(row.tariffPaisePerKwh !== undefined || row.maxCompatiblePowerKw !== undefined) && (
            <dl className="grid gap-0.5">
              {row.tariffPaisePerKwh !== undefined && <Fact label="Price">{formatTariff(row.tariffPaisePerKwh)}</Fact>}
              {row.maxCompatiblePowerKw !== undefined && <Fact label="Power">up to {formatPowerKw(row.maxCompatiblePowerKw)}</Fact>}
            </dl>
          )}
        </>
      )}
    </li>
  );
}

/** Stations side by side, using only the server's values. The scope line says what was compared, which is not the whole network. */
export function StationComparisonCard({ card, staleness = "current" }: { card: ComparisonCard; staleness?: Staleness }) {
  const compared = card.stations.filter((s) => s.comparable).length;
  const left = card.stations.length - compared;
  return (
    <CardShell
      icon={Scale}
      title="Station comparison"
      subtitle={`Only the stations you asked about, not every EV Spot station`}
      staleness={staleness}
      staleDetail="Prices and availability may have changed."
    >
      <ul aria-label="Compared stations" className="grid gap-2">
        {card.stations.map((row) => (
          <ComparisonRow key={row.stationId} row={row} best={card.best} showAvailability={staleness === "current"} />
        ))}
      </ul>
      {left > 0 && (
        <Note tone="question">
          {left === 1 ? "One station" : `${left} stations`} could not be compared, so the labels above cover the {compared === 1 ? "one station" : `${compared} stations`} that could.
        </Note>
      )}
      <Note>{card.bestScope}</Note>
    </CardShell>
  );
}
