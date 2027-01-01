import { lazy, Suspense, useMemo, useState } from "react";
import { LocateFixed } from "lucide-react";
import { Button } from "../../../components/ui/button";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { Form, FormControl, FormDescription, FormItem, FormLabel, FormMessage, Input, Select } from "../../../components/ui/form";
import { notify } from "../../../lib/notify";
import { parseApiError } from "../../../utils/apiError";
import { searchPlaces } from "../../../lib/map/geocode.service";
import type { LatLng } from "../../../lib/map/map.types";
import { getOwnerBookings } from "../../booking/services/ownerBooking.service";
import { addMyStation, CONNECTOR_TYPES, updateMyStation, type ConnectorType, type NewStation, type OwnerStation, type ProviderType, type StationStatus } from "../services/station.service";

/** The map is loaded only when the form is open. */
const LocationPicker = lazy(() => import("./LocationPicker"));

interface ConnectorRow {
  type: ConnectorType;
  powerKw: string;
}

interface Props {
  /** When set, the form edits this station instead of adding a new one. */
  station?: OwnerStation;
  onSaved: (station: OwnerStation) => void;
  onCancel: () => void;
}

const emptyRow = (): ConnectorRow => ({ type: "CCS2", powerKw: "" });

const PROVIDER_OPTIONS: { value: ProviderType; label: string }[] = [
  { value: "house_owner", label: "House owner" },
  { value: "station_owner", label: "Commercial station owner" },
];

const STATUS_OPTIONS: { value: StationStatus; label: string }[] = [
  { value: "available", label: "Available" },
  { value: "busy", label: "Busy" },
  { value: "offline", label: "Offline" },
];

/** What going offline will do to what drivers have booked, for the owner to read before saying yes. */
async function whatOfflineCancels(stationId: string): Promise<string> {
  const rest = "Waiting walk-ins are cancelled too, and drivers can't book until you change the status back.";
  try {
    const count = (await getOwnerBookings()).filter((b) => b.stationId === stationId && (b.status === "pending" || b.status === "confirmed") && Date.parse(b.endsAt) > Date.now()).length;
    const booked = count === 0 ? "No upcoming bookings are affected." : `${count} upcoming ${count === 1 ? "booking" : "bookings"} will be cancelled and refunded.`;
    return `${booked} ${rest}`;
  } catch {
    return `Upcoming bookings will be cancelled and refunded. ${rest}`;
  }
}

/** Add or edit a station. The server checks everything again; these messages just save a round trip. */
export function StationForm({ station: saved, onSaved, onCancel }: Props) {
  const editing = saved !== undefined;
  // The form starts from what the owner last asked for, so a waiting change is not lost by saving again.
  const station = saved && { ...saved, ...saved.pendingChange };
  const [name, setName] = useState(station?.name ?? "");
  const [address, setAddress] = useState(station?.address ?? "");
  const [latitude, setLatitude] = useState(station ? String(station.latitude) : "");
  const [longitude, setLongitude] = useState(station ? String(station.longitude) : "");
  const [status, setStatus] = useState<StationStatus>(station?.status ?? "available");
  const [providerType, setProviderType] = useState<ProviderType>(station?.providerType ?? "house_owner");
  /** The price per kWh in rupees, as typed. Sent to the server in paise. */
  const [tariff, setTariff] = useState(station ? String(station.tariffPaisePerKwh / 100) : "10");
  const [connectors, setConnectors] = useState<ConnectorRow[]>(
    station?.connectors.length ? station.connectors.map((c) => ({ type: c.type, powerKw: c.powerKw !== undefined ? String(c.powerKw) : "" })) : [emptyRow()],
  );
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const [locating, setLocating] = useState(false);
  /** Set while the owner is asked to confirm going offline: what that will cancel, and what to save on yes. */
  const [goingOffline, setGoingOffline] = useState<{ description: string; payload: NewStation } | null>(null);

  /** The position typed or picked, when both numbers are valid. */
  const pinnedPosition = (lat: string, lng: string): LatLng | null => {
    const la = Number(lat);
    const ln = Number(lng);
    return lat.trim() && lng.trim() && Number.isFinite(la) && Number.isFinite(ln) && Math.abs(la) <= 90 && Math.abs(ln) <= 180 ? [la, ln] : null;
  };

  /** A tap or drag on the map fills in the coordinates. */
  const pickLocation = ([lat, lng]: LatLng) => {
    setLatitude(lat.toFixed(6));
    setLongitude(lng.toFixed(6));
    setErrors((e) => ({ ...e, latitude: undefined, longitude: undefined }));
  };

  const setConnector = (index: number, patch: Partial<ConnectorRow>) => setConnectors((rows) => rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));

  /** Fills the coordinates from the address, using the same place search as the map. */
  const findLocation = async () => {
    const query = address.trim();
    if (query.length < 5) {
      setErrors((e) => ({ ...e, address: "Enter the address first." }));
      return;
    }
    setLocating(true);
    try {
      const [place] = await searchPlaces(query);
      if (!place) {
        notify.error("No location found for that address. Enter the latitude and longitude instead.");
        return;
      }
      pickLocation(place.position);
      setErrors((e) => ({ ...e, latitude: undefined, longitude: undefined }));
    } catch (e) {
      notify.error(parseApiError(e).message);
    } finally {
      setLocating(false);
    }
  };

  const validate = (): Record<string, string | undefined> => {
    const e: Record<string, string | undefined> = {};
    const lat = Number(latitude);
    const lng = Number(longitude);
    if (name.trim().length < 2 || name.trim().length > 80) e.name = "Enter a station name of 2 to 80 characters.";
    if (address.trim().length < 5 || address.trim().length > 200) e.address = "Enter the station address (5 to 200 characters).";
    if (latitude.trim() === "" || !Number.isFinite(lat) || lat < -90 || lat > 90) e.latitude = "Latitude must be between -90 and 90.";
    if (longitude.trim() === "" || !Number.isFinite(lng) || lng < -180 || lng > 180) e.longitude = "Longitude must be between -180 and 180.";
    const rupees = Number(tariff);
    if (tariff.trim() === "" || !Number.isFinite(rupees) || rupees < 1 || rupees > 100 || Math.abs(rupees * 100 - Math.round(rupees * 100)) > 1e-6) {
      e.tariff = "Enter the price per kWh from ₹1 to ₹100, up to two decimals.";
    }
    connectors.forEach((c, i) => {
      if (c.powerKw.trim() !== "" && !(Number(c.powerKw) > 0 && Number(c.powerKw) <= 500)) e[`connector${i}`] = "Power must be between 0 and 500 kW.";
    });
    return e;
  };

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (busy) return;
    const found = validate();
    setErrors(found);
    if (Object.values(found).some(Boolean)) return;

    const payload: NewStation = {
      name: name.trim(),
      address: address.trim(),
      latitude: Number(latitude),
      longitude: Number(longitude),
      connectors: connectors.map((c) => ({ type: c.type, ...(c.powerKw.trim() ? { powerKw: Number(c.powerKw) } : {}) })),
      providerType,
      tariffPaisePerKwh: Math.round(Number(tariff) * 100),
    };
    if (saved && !saved.blocked && status === "offline" && saved.status !== "offline") {
      setBusy(true);
      setGoingOffline({ description: await whatOfflineCancels(saved.id), payload });
      setBusy(false);
      return;
    }
    await save(payload);
  };

  const save = async (payload: NewStation) => {
    setBusy(true);
    try {
      const result = station ? await updateMyStation(station.id, station.blocked ? payload : { ...payload, status }) : await addMyStation(payload);
      notify.success(result.pendingChange ? "Changes sent for admin approval." : editing ? "Station updated." : "Station added.");
      onSaved(result);
    } catch (err) {
      const parsed = parseApiError(err);
      setErrors(parsed.errors ?? {});
      if (!parsed.errors) notify.error(parsed.message);
    } finally {
      setBusy(false);
    }
  };

  // Only changes when the coordinates do, so the map does not re-centre on unrelated edits.
  const pinned = useMemo(() => pinnedPosition(latitude, longitude), [latitude, longitude]);

  return (
    <>
      <Form onSubmit={submit} noValidate className="grid gap-4">
        <FormItem>
          <FormLabel htmlFor="station-name" required>
            Station name
          </FormLabel>
          <FormControl>
            <Input id="station-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="Marine Drive Charger" error={errors.name} />
          </FormControl>
          <FormMessage error={errors.name} />
        </FormItem>

        <FormItem>
          <FormLabel htmlFor="station-address" required>
            Address
          </FormLabel>
          <FormControl>
            <Input id="station-address" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Street, town, state" error={errors.address} />
          </FormControl>
          <FormMessage error={errors.address} />
          <div>
            <Button type="button" variant="outline" size="sm" leftIcon={<LocateFixed className="size-4" />} isLoading={locating} onClick={findLocation}>
              Find location from address
            </Button>
          </div>
        </FormItem>

        <FormItem>
          <FormLabel htmlFor="station-provider" required>
            Provider type
          </FormLabel>
          <FormControl>
            <Select id="station-provider" value={providerType} onChange={(e) => setProviderType(e.target.value as ProviderType)} options={PROVIDER_OPTIONS} />
          </FormControl>
          <FormDescription>A house owner lists a charger at home. A commercial station owner runs a public site.</FormDescription>
        </FormItem>

        <FormItem>
          <FormLabel htmlFor="station-tariff" required>
            Price per kWh (₹)
          </FormLabel>
          <FormControl>
            <Input id="station-tariff" inputMode="decimal" value={tariff} onChange={(e) => setTariff(e.target.value)} placeholder="12" error={errors.tariff} />
          </FormControl>
          <FormDescription>What drivers pay for the energy delivered. Changing it affects new bookings only, and does not need a new review.</FormDescription>
          <FormMessage error={errors.tariff} />
        </FormItem>

        <fieldset className="grid gap-3">
          <legend className="eyebrow mb-1">Location</legend>
          <Suspense fallback={<div className="grid h-72 place-items-center rounded-2xl border border-line text-sm text-ink-secondary">Loading map…</div>}>
            <LocationPicker value={pinned} onPick={pickLocation} />
          </Suspense>
          <div className="grid grid-cols-2 gap-3">
            <FormItem>
              <FormLabel htmlFor="station-lat" required>
                Latitude
              </FormLabel>
              <FormControl>
                <Input id="station-lat" inputMode="decimal" value={latitude} onChange={(e) => setLatitude(e.target.value)} placeholder="9.9816" error={errors.latitude} />
              </FormControl>
              <FormMessage error={errors.latitude} />
            </FormItem>
            <FormItem>
              <FormLabel htmlFor="station-lng" required>
                Longitude
              </FormLabel>
              <FormControl>
                <Input id="station-lng" inputMode="decimal" value={longitude} onChange={(e) => setLongitude(e.target.value)} placeholder="76.2791" error={errors.longitude} />
              </FormControl>
              <FormMessage error={errors.longitude} />
            </FormItem>
          </div>
        </fieldset>

        <fieldset className="grid gap-3">
          <legend className="eyebrow mb-1">Connectors (1 to 6)</legend>
          {connectors.map((c, i) => (
            <div key={i} className="grid grid-cols-[1fr_7rem_auto] items-start gap-2">
              <FormItem>
                <FormLabel htmlFor={`connector-type-${i}`} className="sr-only">
                  Connector type
                </FormLabel>
                <FormControl>
                  <Select
                    id={`connector-type-${i}`}
                    value={c.type}
                    onChange={(e) => setConnector(i, { type: e.target.value as ConnectorType })}
                    options={CONNECTOR_TYPES.map((t) => ({ value: t, label: t }))}
                  />
                </FormControl>
              </FormItem>
              <FormItem>
                <FormLabel htmlFor={`connector-kw-${i}`} className="sr-only">
                  Power in kW
                </FormLabel>
                <FormControl>
                  <Input
                    id={`connector-kw-${i}`}
                    inputMode="decimal"
                    placeholder="kW"
                    value={c.powerKw}
                    onChange={(e) => setConnector(i, { powerKw: e.target.value })}
                    error={errors[`connector${i}`]}
                  />
                </FormControl>
                <FormMessage error={errors[`connector${i}`]} />
              </FormItem>
              <Button type="button" variant="ghost" size="sm" disabled={connectors.length === 1} onClick={() => setConnectors((rows) => rows.filter((_, j) => j !== i))}>
                Remove
              </Button>
            </div>
          ))}
          <div>
            <Button type="button" variant="outline" size="sm" disabled={connectors.length >= 6} onClick={() => setConnectors((rows) => [...rows, emptyRow()])}>
              Add connector
            </Button>
          </div>
        </fieldset>

        {editing && station?.blocked && (
          <p role="status" className="rounded-xl border border-line bg-accent-tint p-3 text-sm text-ink-secondary">
            This station is suspended while an admin has it blocked. Your status is kept and applies again once it is unblocked.
          </p>
        )}
        {editing && !station?.blocked && (
          <FormItem>
            <FormLabel htmlFor="station-status">Status</FormLabel>
            <FormControl>
              <Select id="station-status" value={status} onChange={(e) => setStatus(e.target.value as StationStatus)} options={STATUS_OPTIONS} />
            </FormControl>
          </FormItem>
        )}

        <div className="flex justify-end gap-3">
          <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" isLoading={busy} disabled={busy}>
            {editing ? "Save changes" : "Add station"}
          </Button>
        </div>
      </Form>
      <ConfirmDialog
        open={goingOffline !== null}
        title="Set this station offline?"
        description={goingOffline?.description}
        confirmLabel="Go offline"
        busy={busy}
        onConfirm={() => {
          const payload = goingOffline!.payload;
          void save(payload).then(() => setGoingOffline(null));
        }}
        onCancel={() => setGoingOffline(null)}
      />
    </>
  );
}
