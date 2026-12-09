import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { Form, FormControl, FormDescription, FormItem, FormLabel, FormMessage, Input, Select } from "../../../components/ui/form";
import { notify } from "../../../lib/notify";
import { parseApiError } from "../../../utils/apiError";
import { addCar, updateCar, type Car, type CarInput } from "../services/car.service";
import { CONNECTOR_TYPES, type CarConnectorType } from "../constants/connectors";

interface Props {
  /** Set to edit a saved car. Leave out to add one. */
  car?: Car;
  onSaved: (car: Car) => void;
  onCancel: () => void;
}

/** Registration: letters, digits, spaces and dashes, such as KL-07-AB-1234. */
const REGISTRATION_RE = /^[A-Z0-9][A-Z0-9 -]{3,18}$/;

/** Add or edit a car: its name, registration number, battery capacity and charging connector. */
export function CarForm({ car, onSaved, onCancel }: Props) {
  const [nickname, setNickname] = useState(car?.nickname ?? "");
  const [registrationNumber, setRegistrationNumber] = useState(car?.registrationNumber ?? "");
  const [batteryKwh, setBatteryKwh] = useState(car?.batteryKwh !== undefined ? String(car.batteryKwh) : "");
  const [connectorType, setConnectorType] = useState<CarConnectorType | "">(car?.connectorType ?? "");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const registration = registrationNumber.trim().toUpperCase();
    const battery = Number(batteryKwh.trim());
    const next: Record<string, string> = {};
    if (!nickname.trim()) next.nickname = "Enter the car name.";
    if (!REGISTRATION_RE.test(registration)) next.registrationNumber = "Enter the registration number, for example KL-07-AB-1234.";
    if (!batteryKwh.trim() || !Number.isFinite(battery) || battery < 1 || battery > 300) next.batteryKwh = "Enter the battery capacity in kWh (1 to 300).";
    if (!connectorType) next.connectorType = "Choose the charging connector your car uses.";
    setErrors(next);
    if (Object.keys(next).length || !connectorType) return;

    const input: CarInput = { nickname: nickname.trim(), registrationNumber: registration, batteryKwh: battery, connectorType };
    setBusy(true);
    try {
      const saved = car ? await updateCar(car.id, input) : await addCar(input);
      notify.success(car ? "Car updated." : "Car added.");
      onSaved(saved);
    } catch (err) {
      notify.error(parseApiError(err).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Form onSubmit={submit} noValidate className="grid gap-4">
      <FormItem>
        <FormLabel htmlFor="car-nickname" required>
          Car name
        </FormLabel>
        <FormControl>
          <Input id="car-nickname" value={nickname} onChange={(e) => setNickname(e.target.value)} placeholder="Fortuner" maxLength={40} error={errors.nickname} />
        </FormControl>
        <FormMessage error={errors.nickname} />
      </FormItem>

      <FormItem>
        <FormLabel htmlFor="car-registration" required>
          Registration number
        </FormLabel>
        <FormControl>
          <Input
            id="car-registration"
            value={registrationNumber}
            onChange={(e) => setRegistrationNumber(e.target.value.toUpperCase())}
            placeholder="KL-XX-XXXX"
            maxLength={20}
            autoCapitalize="characters"
            error={errors.registrationNumber}
          />
        </FormControl>
        <FormMessage error={errors.registrationNumber} />
      </FormItem>

      <FormItem>
        <FormLabel htmlFor="car-battery" required>
          Battery capacity (kWh)
        </FormLabel>
        <FormControl>
          <Input id="car-battery" inputMode="decimal" value={batteryKwh} onChange={(e) => setBatteryKwh(e.target.value)} placeholder="40.5" error={errors.batteryKwh} />
        </FormControl>
        <FormDescription>The usable battery size, from your car's specifications.</FormDescription>
        <FormMessage error={errors.batteryKwh} />
      </FormItem>

      <FormItem>
        <FormLabel htmlFor="car-connector" required>
          Connector type
        </FormLabel>
        <FormControl>
          <Select
            id="car-connector"
            value={connectorType}
            onChange={(e) => setConnectorType(e.target.value as CarConnectorType | "")}
            options={[{ value: "", label: "Choose a connector", disabled: true }, ...CONNECTOR_TYPES.map((t) => ({ value: t, label: t }))]}
            error={errors.connectorType}
          />
        </FormControl>
        <FormMessage error={errors.connectorType} />
      </FormItem>

      <div className="flex flex-wrap gap-3">
        <Button type="submit" isLoading={busy}>
          {car ? "Save car" : "Add car"}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
      </div>
    </Form>
  );
}
