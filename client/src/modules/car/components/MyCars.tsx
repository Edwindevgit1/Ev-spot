import { BatteryCharging, LocateFixed, MapPin, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "../../../components/ui/button";
import { Card } from "../../../components/ui/card";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { StatusBadge, type StationDisplayStatus } from "../../../components/ui/status-badge";
import { notify } from "../../../lib/notify";
import { useGeolocation } from "../../../lib/map/useGeolocation";
import { parseApiError } from "../../../utils/apiError";
import { findNearbyStations, listCars, removeCar, type Car, type NearbyStation } from "../services/car.service";
import { CarForm } from "./CarForm";

/** The driver's cars. Each car can find the nearest approved stations that have its connector. */
export function MyCars() {
  const [cars, setCars] = useState<Car[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  /** The car being added (`"new"`) or edited, or null when the form is closed. */
  const [editing, setEditing] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<Car | null>(null);
  const [removing, setRemoving] = useState(false);
  /** The car whose nearby chargers are open, and what was found for it. */
  const [nearbyFor, setNearbyFor] = useState<string | null>(null);
  const [nearby, setNearby] = useState<NearbyStation[] | null>(null);
  const [nearbyBusy, setNearbyBusy] = useState(false);
  const [nearbyError, setNearbyError] = useState<string | null>(null);
  const location = useGeolocation();

  useEffect(() => {
    let cancelled = false;
    listCars()
      .then((c) => !cancelled && setCars(c))
      .catch((e) => !cancelled && setLoadError(parseApiError(e).message));
    return () => {
      cancelled = true;
    };
  }, []);

  const findChargers = async (car: Car) => {
    if (nearbyFor === car.id) {
      setNearbyFor(null);
      return;
    }
    setNearbyFor(car.id);
    setNearby(null);
    setNearbyError(null);
    if (!location.current) {
      setNearbyError(location.status === "denied" ? "Allow location access to find chargers near you." : "Finding your location…");
      return;
    }
    const [lat, lng] = location.current.position;
    setNearbyBusy(true);
    try {
      setNearby(await findNearbyStations(car.id, lat, lng));
    } catch (e) {
      setNearbyError(parseApiError(e).message);
    } finally {
      setNearbyBusy(false);
    }
  };

  const onSaved = (saved: Car) => {
    setCars((list) => {
      const exists = list?.some((c) => c.id === saved.id);
      return exists ? (list ?? []).map((c) => (c.id === saved.id ? saved : c)) : [...(list ?? []), saved];
    });
    setEditing(null);
  };

  const confirmRemoveCar = async () => {
    if (!confirmRemove) return;
    setRemoving(true);
    try {
      await removeCar(confirmRemove.id);
      setCars((list) => list?.filter((c) => c.id !== confirmRemove.id) ?? null);
      if (nearbyFor === confirmRemove.id) setNearbyFor(null);
      notify.success("Car removed.");
      setConfirmRemove(null);
    } catch (e) {
      notify.error(parseApiError(e).message);
    } finally {
      setRemoving(false);
    }
  };

  return (
    <div className="grid gap-5">
      {loadError && (
        <p role="alert" className="text-sm text-ink-secondary">
          {loadError}
        </p>
      )}

      {cars && cars.length === 0 && editing !== "new" && (
        <Card className="grid gap-3">
          <p className="text-sm text-ink-secondary">Add your car with its charging connector. We will find the nearest chargers that work with it.</p>
          <div>
            <Button leftIcon={<Plus className="size-4" />} onClick={() => setEditing("new")}>
              Add your car
            </Button>
          </div>
        </Card>
      )}

      {cars?.map((car) => {
        const open = nearbyFor === car.id;
        return (
          <Card key={car.id} className="grid gap-4">
            {editing === car.id ? (
              <CarForm car={car} onSaved={onSaved} onCancel={() => setEditing(null)} />
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 grid gap-1">
                    <p className="truncate font-semibold">{car.nickname}</p>
                    {car.registrationNumber && <p className="font-mono text-sm text-ink-secondary">{car.registrationNumber}</p>}
                    <p className="inline-flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-ink-secondary">
                      <span className="inline-flex items-center gap-1.5">
                        <BatteryCharging className="size-4" aria-hidden /> {car.connectorType}
                      </span>
                      {car.batteryKwh !== undefined && <span className="text-ink-muted">{car.batteryKwh} kWh battery</span>}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" leftIcon={<MapPin className="size-4" />} onClick={() => findChargers(car)} aria-expanded={open}>
                      {open ? "Hide chargers" : "Find chargers"}
                    </Button>
                    <Button size="sm" variant="outline" leftIcon={<Pencil className="size-4" />} onClick={() => setEditing(car.id)}>
                      Edit
                    </Button>
                    <Button size="sm" variant="ghost" leftIcon={<Trash2 className="size-4" />} onClick={() => setConfirmRemove(car)}>
                      Remove
                    </Button>
                  </div>
                </div>

                {open && (
                  <div className="grid gap-3 border-t border-line pt-4" aria-live="polite">
                    {nearbyBusy && <p className="text-sm text-ink-secondary">Looking for {car.connectorType} chargers near you…</p>}
                    {nearbyError && !nearbyBusy && <p className="text-sm text-ink-secondary">{nearbyError}</p>}
                    {nearby && nearby.length === 0 && <p className="text-sm text-ink-secondary">No approved stations with a {car.connectorType} connector yet.</p>}
                    {nearby && nearby.length > 0 && (
                      <ul className="grid gap-3">
                        {nearby.map((f) => {
                          return (
                            <li key={f.station.id} className="grid gap-2 rounded-xl border border-line p-4">
                              <div className="flex flex-wrap items-start justify-between gap-3">
                                <div className="min-w-0 grid gap-1">
                                  <p className="font-semibold">{f.station.name}</p>
                                  <p className="text-sm text-ink-secondary">{f.station.address}</p>
                                  <p className="text-xs text-ink-muted">
                                    {f.distanceKm} km away{f.connectorPowerKw !== undefined && ` · up to ${f.connectorPowerKw} kW`}
                                  </p>
                                </div>
                                <StatusBadge status={f.station.status as StationDisplayStatus} />
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                    {!location.current && location.status !== "denied" && !nearbyError && !nearbyBusy && (
                      <p className="inline-flex items-center gap-2 text-xs text-ink-muted">
                        <LocateFixed className="size-3.5" aria-hidden /> Using your location
                      </p>
                    )}
                  </div>
                )}
              </>
            )}
          </Card>
        );
      })}

      {editing === "new" ? (
        <Card>
          <CarForm onSaved={onSaved} onCancel={() => setEditing(null)} />
        </Card>
      ) : (
        (!cars || cars.length < 10) && (
          <div>
            <Button variant="outline" leftIcon={<Plus className="size-4" />} onClick={() => setEditing("new")}>
              Add a car
            </Button>
          </div>
        )
      )}

      <ConfirmDialog
        open={confirmRemove !== null}
        title="Remove this car?"
        description={confirmRemove ? `${confirmRemove.nickname} will be removed from your account.` : undefined}
        confirmLabel="Remove car"
        cancelLabel="Keep car"
        busy={removing}
        onConfirm={confirmRemoveCar}
        onCancel={() => setConfirmRemove(null)}
      />
    </div>
  );
}
