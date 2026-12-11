import { CarFront } from "lucide-react";
import type { VehicleCard as VehicleCardData } from "../../types";
import { CardShell, Fact, Note, type Staleness } from "./CardShell";

/** The car EV Spot has on record for the driver, and what EV Spot does not record about it. */
export function VehicleCard({ card, staleness = "current" }: { card: VehicleCardData; staleness?: Staleness }) {
  const v = card.vehicle;
  return (
    <CardShell icon={CarFront} title={v.nickname} subtitle="Your car in EV Spot" staleness={staleness}>
      <dl className="grid gap-0.5">
        {v.registrationNumber && <Fact label="Registration">{v.registrationNumber}</Fact>}
        <Fact label="Connector">{v.connectorType}</Fact>
        {v.batteryKwh !== undefined && <Fact label="Battery">{v.batteryKwh} kWh</Fact>}
      </dl>
      {card.notRecordedByEvSpot.length > 0 && <Note>EV Spot does not record: {card.notRecordedByEvSpot.join(", ")}.</Note>}
    </CardShell>
  );
}
