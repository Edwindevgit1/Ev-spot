import { CarFront } from "lucide-react";
import type { VehicleRequiredCard as VehicleRequiredData } from "../../types";
import { CardShell, Fact, type Staleness } from "./CardShell";

/** The assistant needs to know which car. The driver picks it in the car menu at the top of the map; nothing here changes the selection. */
export function VehicleRequiredCard({ card, staleness = "current" }: { card: VehicleRequiredData; staleness?: Staleness }) {
  return (
    <CardShell icon={CarFront} title="Choose your car first" subtitle="I need to know which car you are charging" staleness={staleness}>
      <p className="text-xs text-ink-secondary">Pick your car from the car menu at the top of the map, then ask again.</p>
      {card.cars.length === 0 ? (
        <p className="text-xs text-ink-secondary">You have no car saved yet. Add one in EV Spot, then ask again.</p>
      ) : (
        <ul aria-label="Your cars" className="grid gap-1">
          {card.cars.map((c) => (
            <li key={c.id} className="rounded-lg border border-line bg-bg px-2.5 py-1.5">
              <p className="break-words text-xs font-semibold">{c.nickname}</p>
              <dl>
                <Fact label="Connector">{[c.connectorType, c.registrationNumber].filter(Boolean).join(" · ")}</Fact>
              </dl>
            </li>
          ))}
        </ul>
      )}
    </CardShell>
  );
}
