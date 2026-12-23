import { useState } from "react";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { Select } from "../../../components/ui/form";
import { notify } from "../../../lib/notify";
import { parseApiError } from "../../../utils/apiError";
import type { Car } from "../../car/services/car.service";
import type { Station } from "../../../lib/map/map.types";
import type { WalkIn } from "../constants/walkIn.types";
import { requestWalkIn } from "../services/walkIn.service";

interface Props {
  station: Station;
  cars: Car[];
  /** The car in use on the map. Chosen first. */
  initialCarId: string | null;
  onClose: () => void;
  /** Called with the new walk-in once the station has it. */
  onRequested: (walkIn: WalkIn) => void;
}

/** Asks a station for a charger without a booking. The owner checks one and accepts or declines. */
export function WalkInRequestDialog({ station, cars, initialCarId, onClose, onRequested }: Props) {
  const [carId, setCarId] = useState(initialCarId ?? cars[0]?.id ?? "");
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    try {
      const walkIn = await requestWalkIn(station.id, carId);
      notify.success("Request sent. The station will check a charger for you.");
      onRequested(walkIn);
    } catch (e) {
      notify.error(parseApiError(e).message);
      setBusy(false);
    }
  };

  return (
    <ConfirmDialog
      open
      title={`Charge at ${station.name}`}
      description="Walk in without a booking. The station checks a charger is free, then tells you the exact cost after charging. Pay from your wallet when it is done."
      confirmLabel="Ask for a charger"
      busy={busy}
      confirmDisabled={!carId || cars.length === 0}
      onConfirm={submit}
      onCancel={onClose}
    >
      {cars.length === 0 ? (
        <p className="text-sm text-ink-secondary">Add a car with its battery size first, under your profile.</p>
      ) : (
        <Select
          id="walkin-car"
          aria-label="Your car"
          value={carId}
          onChange={(e) => setCarId(e.target.value)}
          options={cars.map((c) => ({ value: c.id, label: `${c.nickname}${c.registrationNumber ? ` · ${c.registrationNumber}` : ""} (${c.connectorType})` }))}
        />
      )}
    </ConfirmDialog>
  );
}
