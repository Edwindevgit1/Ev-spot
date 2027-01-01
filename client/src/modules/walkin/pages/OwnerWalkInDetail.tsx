import { ArrowLeft, Mail, Phone } from "lucide-react";
import { useEffect, useState } from "react";
import { ChargingProgress } from "../../charging/components/ChargingProgress";
import { Link, useParams } from "react-router";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { BatteryStack, type BatteryStage } from "../../../components/ui/battery-stack";
import { Button } from "../../../components/ui/button";
import { ChatLink } from "../../chat/components/ChatLink";
import { Card } from "../../../components/ui/card";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { Input, Select, Textarea } from "../../../components/ui/form";
import { PageHeading } from "../../../components/ui/page-heading";
import { notify } from "../../../lib/notify";
import { parseApiError } from "../../../utils/apiError";
import { istDateTime, istTime } from "../../../utils/dates";
import { RestrictedBadge } from "../../subscription/components/OwnerAccess";
import { useOwnerAccess } from "../../subscription/hooks/useOwnerAccess";
import { formatRupees } from "../../../utils/money";
import type { OwnerWalkInDetail as Detail } from "../constants/walkIn.types";
import { Field, InfoCard, Mono, Progress, Row } from "../components/WalkInParts";
import { WalkInStatusBadge } from "./OwnerWalkIns";
import { EnergyCorrection } from "../../payment/components/EnergyCorrection";
import { previewCorrection, sendCorrection } from "../../payment/services/payment.service";
import { acceptWalkIn, cancelRequest, cancelReservation, finishWalkIn, getOwnerWalkIn, startWalkIn } from "../services/ownerWalkIn.service";
import { queueLabel } from "../utils/queue";

const MIN_NOTE = 3;

type Dialog = null | "accept" | "cancelRequest" | "cancelReservation" | "start" | "complete";

/** One walk-in in full: the driver, the car, the charger and the money, plus what the owner does next. */
export default function OwnerWalkInDetail() {
  const { id = "" } = useParams();
  const [w, setW] = useState<Detail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const access = useOwnerAccess();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [reason, setReason] = useState("");
  const [chargerIndex, setChargerIndex] = useState("");
  const [socCurrent, setSocCurrent] = useState("");
  const [socTarget, setSocTarget] = useState("");
  const [consumed, setConsumed] = useState("");
  /** The battery level the charger reports while charging, when a charger is connected. */
  const [liveLevel, setLiveLevel] = useState<number>();

  useEffect(() => {
    let cancelled = false;
    getOwnerWalkIn(id)
      .then((d) => !cancelled && setW(d))
      .catch((e) => !cancelled && setLoadError(parseApiError(e).message));
    return () => {
      cancelled = true;
    };
  }, [id]);

  /** Runs one owner action, shows the result, and replaces the walk-in with the server's copy. */
  const run = async (action: () => Promise<Detail>, success: string): Promise<boolean> => {
    setBusy(true);
    try {
      setW(await action());
      notify.success(success);
      return true;
    } catch (e) {
      notify.error(parseApiError(e).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const back = (
    <Link to={APP_ROUTES.USER.OWNER_WALK_INS} className="inline-flex items-center gap-2 text-sm text-ink-secondary hover:text-ink">
      <ArrowLeft className="size-4" aria-hidden /> Back to walk-ins
    </Link>
  );

  if (loadError)
    return (
      <div className="grid gap-6">
        {back}
        <p role="alert" className="text-sm text-ink-secondary">
          {loadError}
        </p>
      </div>
    );
  if (!w)
    return (
      <div className="grid gap-6">
        {back}
        <p role="status" className="text-sm text-ink-secondary">
          Loading walk-in…
        </p>
      </div>
    );

  // The battery levels the owner typed, checked the way the server checks them.
  const cur = Number(socCurrent);
  const tgt = Number(socTarget);
  const socOk = socCurrent !== "" && socTarget !== "" && cur >= 0 && cur < tgt && tgt <= 100;
  const typedEnergy = socOk ? (w.vehicle.batteryKwh * (tgt - cur)) / 100 : null;

  // What completing would do, from the energy typed in. The server works it out again.
  const maxKwh = w.vehicle.batteryKwh;
  const rate = w.charging.tariffPaisePerKwh;
  const usedKwh = Number(consumed);
  const usedValid = consumed.trim() !== "" && Number.isFinite(usedKwh) && usedKwh > 0 && usedKwh <= maxKwh;
  const usedPaise = usedValid ? Math.round(usedKwh * rate) : 0;

  const fitting = w.station.connectors.map((c, i) => ({ c, i })).filter(({ c }) => c.type === w.vehicle.connectorType);
  const charger = w.charger;
  const chargerText = charger ? [charger.id, charger.type, charger.connector, charger.powerKw !== undefined ? `${charger.powerKw} kW` : undefined].filter(Boolean).join(" · ") : "";
  const energyKwh = w.charging.energyKwh;
  const costPaise = w.charging.estimatedCostPaise;
  const paid = w.payment.paid;

  // Cancelled and declined walk-ins never charge, so no battery is drawn for them.
  const STAGE: Partial<Record<Detail["status"], BatteryStage>> = {
    requested: "booked",
    accepted: "booked",
    charging: "charging",
    awaiting_payment: "charged",
    completed: "charged",
    written_off: "charged",
  };
  const stage = STAGE[w.status];
  const { socCurrent: arrival, socTarget: target } = w.charging;
  // The level reached is worked out from the energy delivered. Without it, the target is shown.
  const reached = arrival !== undefined && w.vehicle.batteryKwh && w.payment.consumedKwh !== undefined ? Math.min(100, arrival + (w.payment.consumedKwh / w.vehicle.batteryKwh) * 100) : undefined;

  return (
    <div className="grid gap-6">
      {back}
      <PageHeading
        eyebrow="Walk-in"
        title={<span className="font-mono">{w.reference}</span>}
        description={`${w.station.name}${charger?.id ? ` · ${charger.id}` : ""} · asked ${istDateTime(w.timeline.requestedAt)}`}
      />

      <div className="flex flex-wrap items-center gap-2">
        <WalkInStatusBadge status={w.status} />
        <span className="rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold text-ink-secondary">
          {paid ? "Paid" : w.status === "awaiting_payment" ? "Awaiting payment" : "Not paid"}
        </span>
        <ChatLink kind="walk_in" sessionId={w.id} status={w.status} label="Message driver" className="ml-auto" />
      </div>

      <Progress w={w} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        {/* What to do next and the money come first on a phone, and sit to the right on a wide screen. */}
        <aside className="grid gap-6 lg:col-start-2 lg:row-start-1 lg:sticky lg:top-6">
          <Card className="grid gap-4">
            <p className="text-lg font-semibold">Next step</p>
            {stage && <BatteryStack stage={stage} from={arrival} to={target} level={stage === "charging" ? liveLevel : stage === "charged" ? reached : undefined} />}

            {w.stopBy && (w.status === "accepted" || w.status === "charging") && (
              <p className="text-sm font-semibold">This charger is booked from {istDateTime(w.stopBy)}. The walk-in has to stop by then.</p>
            )}

            {w.status === "requested" && (
              <>
                <p className="text-sm text-ink-secondary">
                  Check a charger is free at {w.station.name} for {w.customer.name || "this driver"}. Reserve one that fits the car, or cancel the request with a reason.
                </p>
                {(w.queuePosition ?? 1) > 1 && <p className="text-sm font-semibold">This driver is {queueLabel(w.queuePosition!)}. Reserve for the earlier driver first, or cancel that request.</p>}
                <div className="flex flex-wrap gap-3">
                  {access && !access.receiveBookings && <RestrictedBadge />}
                  <Button
                    isLoading={busy}
                    disabled={access?.receiveBookings !== true || fitting.length === 0 || (w.queuePosition ?? 1) > 1}
                    onClick={() => {
                      setChargerIndex("");
                      setDialog("accept");
                    }}
                  >
                    Reserve a charger
                  </Button>
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setReason("");
                      setDialog("cancelRequest");
                    }}
                  >
                    Cancel request
                  </Button>
                </div>
                {fitting.length === 0 && <p className="text-xs text-ink-muted">No charger here fits this car, so it cannot be reserved. Cancel the request with a reason.</p>}
              </>
            )}

            {w.status === "accepted" && (
              <>
                <p className="text-sm text-ink-secondary">Charger {charger?.id} is reserved. Enter the battery levels, check the details with the driver, then start charging.</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="grid gap-1 text-sm">
                    Battery now (%)
                    <Input id="soc-now" inputMode="numeric" value={socCurrent} onChange={(e) => setSocCurrent(e.target.value)} placeholder="20" />
                  </label>
                  <label className="grid gap-1 text-sm">
                    Battery wanted (%)
                    <Input id="soc-target" inputMode="numeric" value={socTarget} onChange={(e) => setSocTarget(e.target.value)} placeholder="80" />
                  </label>
                </div>
                <p className="text-xs text-ink-muted">
                  {socOk ? `About ${typedEnergy!.toFixed(1)} kWh of a ${w.vehicle.batteryKwh} kWh battery.` : "The battery wanted must be above the battery now."}
                </p>
                <div className="flex flex-wrap gap-3">
                  {access && !access.startSessions && <RestrictedBadge />}
                  <Button disabled={!socOk || busy || access?.startSessions !== true} onClick={() => setDialog("start")}>
                    Review and start charging
                  </Button>
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setReason("");
                      setDialog("cancelReservation");
                    }}
                  >
                    Cancel reservation
                  </Button>
                </div>
                <p className="text-xs text-ink-muted">If you cannot serve this walk-in, cancel the reservation. The driver is told your reason and nothing is charged.</p>
              </>
            )}

            {w.status === "charging" && (
              <>
                <ChargingProgress kind="walk_in" sessionId={w.id} audience="owner" onLevel={setLiveLevel} onRecorded={() => void getOwnerWalkIn(w.id).then(setW, () => undefined)} />
                <p className="text-sm text-ink-secondary">
                  Charging since {w.timeline.startedAt ? istTime(w.timeline.startedAt) : "—"}. When it is finished, enter the energy delivered. The driver then pays for it.
                </p>
                <div>
                  <Button
                    disabled={busy}
                    onClick={() => {
                      setConsumed("");
                      setDialog("complete");
                    }}
                  >
                    Complete charging session
                  </Button>
                </div>
              </>
            )}

            {w.status === "awaiting_payment" && (
              <p className="text-sm text-ink-secondary">
                {w.customer.name || "The driver"} was asked to pay <span className="font-semibold text-ink">{formatRupees(w.payment.consumedPaise ?? 0)}</span> for {w.payment.consumedKwh ?? 0} kWh.
                The session is completed, and you are paid, once they pay.
              </p>
            )}
            {w.status === "completed" && (
              <p className="text-sm text-ink-secondary">
                Completed. {w.payment.consumedKwh ?? 0} kWh delivered, charged {w.timeline.startedAt ? istTime(w.timeline.startedAt) : "—"} to{" "}
                {w.timeline.completedAt ? istTime(w.timeline.completedAt) : "—"}. You earned {formatRupees(w.payment.ownerEarnedPaise ?? 0)}.
              </p>
            )}
            {w.status === "written_off" && (
              <p className="text-sm text-ink-secondary">
                <span className="font-semibold text-ink">Closed by support.</span> The unpaid energy was written off by EV Spot support. The driver was not charged for it.
              </p>
            )}
            {w.status === "cancelled" && (
              <p className="text-sm text-ink-secondary">
                <span className="font-semibold text-ink">Cancelled.</span> {w.statusNote ?? ""}
                {w.timeline.cancelledAt && ` (${istDateTime(w.timeline.cancelledAt)})`} Nothing was charged.
              </p>
            )}
            {w.status === "rejected" && (
              <p className="text-sm text-ink-secondary">
                <span className="font-semibold text-ink">Declined.</span> {w.statusNote ?? "No reason given."}
                {w.timeline.rejectedAt && ` (${istDateTime(w.timeline.rejectedAt)})`} Nothing was charged.
              </p>
            )}
          </Card>

          <InfoCard title="Payment">
            {w.status !== "cancelled" && w.status !== "rejected" && (
              <>
                <Row label={w.payment.consumedPaise !== undefined ? "Charging cost" : "Charging cost (estimated)"}>
                  {w.payment.consumedPaise !== undefined ? formatRupees(w.payment.consumedPaise) : costPaise !== undefined ? formatRupees(costPaise) : "Not yet known"}
                  <span className="block text-xs font-normal text-ink-muted">
                    {w.payment.consumedKwh !== undefined ? `${w.payment.consumedKwh} kWh delivered` : energyKwh !== undefined ? `${energyKwh} kWh` : "Set when charging starts"} × {formatRupees(rate)}
                    /kWh
                  </span>
                </Row>
                <Row label={w.status === "written_off" ? "Written off" : paid ? "Total paid" : "Total due"} strong>
                  {paid ? formatRupees(w.payment.consumedPaise ?? 0) : w.payment.consumedPaise !== undefined ? formatRupees(w.payment.consumedPaise) : "—"}
                </Row>
              </>
            )}
            {(w.payment.ownerEarnedPaise ?? 0) > 0 && (
              <Row label="You earned">
                {formatRupees(w.payment.ownerEarnedPaise ?? 0)}{" "}
                <Link to={APP_ROUTES.USER.OWNER_WALLET} className="ml-1 text-xs font-semibold underline">
                  Wallet
                </Link>
              </Row>
            )}
            <EnergyCorrection
              info={w.energyCorrection}
              preview={(kwh) => previewCorrection("walk_in", w.id, kwh)}
              submit={async (kwh, reason) => setW(await sendCorrection<Detail>("walk_in", w.id, kwh, reason))}
              onStale={() => void getOwnerWalkIn(w.id).then(setW, () => undefined)}
            />
            <Row label="Paid with">
              <span className="capitalize">Wallet</span>
            </Row>
          </InfoCard>
        </aside>

        <div className="grid gap-6 lg:col-start-1 lg:row-start-1">
          <InfoCard title="Customer">
            <Row label="Name">{w.customer.name || <span className="font-normal text-ink-muted">Not given</span>}</Row>
            <Row label="Phone">
              {w.customer.phone ? (
                <a href={`tel:${w.customer.phone}`} className="inline-flex items-center gap-1.5 underline">
                  <Phone className="size-3.5" aria-hidden />
                  {w.customer.phone}
                </a>
              ) : (
                <span className="font-normal text-ink-muted">Not provided</span>
              )}
            </Row>
            <Row label="Email">
              {w.customer.email ? (
                <a href={`mailto:${w.customer.email}`} className="inline-flex items-center gap-1.5 break-all underline">
                  <Mail className="size-3.5 shrink-0" aria-hidden />
                  {w.customer.email}
                </a>
              ) : (
                "—"
              )}
            </Row>
            <Row label="Customer ID">
              <Mono>{w.customer.id}</Mono>
            </Row>
          </InfoCard>

          <Card className="grid gap-1">
            <p className="mb-2 text-lg font-semibold">Vehicle and charging request</p>
            <dl className="divide-y divide-line text-sm">
              <Row label="Car">{w.vehicle.nickname}</Row>
              <Row label="Registration">{w.vehicle.registrationNumber ?? <span className="font-normal text-ink-muted">Not provided</span>}</Row>
              <Row label="Connector">{w.vehicle.connectorType}</Row>
              <Row label="Battery capacity">{`${w.vehicle.batteryKwh} kWh`}</Row>
            </dl>
            <dl className="divide-y divide-line border-t border-line text-sm">
              <Row label="Estimated energy">{energyKwh !== undefined ? `${energyKwh} kWh` : "—"}</Row>
              <Row label="Station tariff">{formatRupees(rate)}/kWh</Row>
              <Row label="Estimated cost" strong>
                {costPaise !== undefined ? formatRupees(costPaise) : "—"}
              </Row>
            </dl>
          </Card>

          <InfoCard title="Walk-in">
            <Row label="Asked on">{istDateTime(w.timeline.requestedAt)}</Row>
            <Row label="Station">
              {w.station.name}
              {w.station.code && <span className="font-normal text-ink-muted"> · {w.station.code}</span>}
            </Row>
            <Row label="Charger">
              {charger ? charger.id : <span className="font-normal text-ink-muted">Not reserved yet</span>}
              {chargerText && charger && (
                <span className="block text-xs font-normal text-ink-muted">
                  {[charger.type, charger.connector, charger.powerKw !== undefined ? `${charger.powerKw} kW` : undefined].filter(Boolean).join(" · ")}
                </span>
              )}
            </Row>
            <Row label="Walk-in ID">
              <Mono>{w.reference}</Mono>
            </Row>
          </InfoCard>
        </div>
      </div>

      <ConfirmDialog
        open={dialog === "accept"}
        title="Reserve a charger"
        description={`Pick a free charger for ${w.vehicle.nickname}. It is reserved for this driver until charging starts.`}
        confirmLabel="Reserve charger"
        cancelLabel="Not yet"
        busy={busy}
        confirmDisabled={chargerIndex === ""}
        onConfirm={async () => {
          if (await run(() => acceptWalkIn(w.id, Number(chargerIndex)), "Charger reserved.")) setDialog(null);
        }}
        onCancel={() => setDialog(null)}
      >
        <label htmlFor="accept-charger" className="mb-1 block text-sm font-semibold">
          Charger
        </label>
        <Select
          id="accept-charger"
          value={chargerIndex}
          onChange={(e) => setChargerIndex(e.target.value)}
          options={[{ value: "", label: "Choose a charger" }, ...fitting.map(({ c, i }) => ({ value: String(i), label: `${c.type}${c.powerKw ? ` · ${c.powerKw} kW` : ""}` }))]}
        />
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === "cancelRequest"}
        title="Cancel this request?"
        description={`${w.customer.name || "The driver"} is told your reason. Nothing was charged.`}
        confirmLabel="Cancel request"
        cancelLabel="Keep request"
        busy={busy}
        confirmDisabled={reason.trim().length < MIN_NOTE}
        onConfirm={async () => {
          if (await run(() => cancelRequest(w.id, reason.trim()), "Request cancelled.")) setDialog(null);
        }}
        onCancel={() => setDialog(null)}
      >
        <label htmlFor="cancel-request-reason" className="mb-1 block text-sm font-semibold">
          Reason (required)
        </label>
        <Textarea id="cancel-request-reason" rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: both chargers are out of order." />
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === "cancelReservation"}
        title="Cancel this reservation?"
        description={`The charger ${charger?.id ?? ""} is released and ${w.customer.name || "the driver"} is told your reason. Nothing was charged.`}
        confirmLabel="Cancel reservation"
        cancelLabel="Keep reservation"
        busy={busy}
        confirmDisabled={reason.trim().length < MIN_NOTE}
        onConfirm={async () => {
          if (await run(() => cancelReservation(w.id, reason.trim()), "Reservation cancelled. The driver has been told.")) setDialog(null);
        }}
        onCancel={() => setDialog(null)}
      >
        <label htmlFor="cancel-res-reason" className="mb-1 block text-sm font-semibold">
          Reason (required)
        </label>
        <Textarea id="cancel-res-reason" rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: the charger needs urgent repair." />
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === "start"}
        title="Start charging"
        description="Check these details with the customer, then start the session."
        confirmLabel="Start charging session"
        cancelLabel="Not yet"
        busy={busy}
        onConfirm={async () => {
          if (await run(() => startWalkIn(w.id, cur, tgt), "Charging started.")) setDialog(null);
        }}
        onCancel={() => setDialog(null)}
      >
        <div className="grid gap-4 text-sm">
          <dl className="grid gap-3 sm:grid-cols-2">
            <Field label="Customer name">{w.customer.name || "Not given"}</Field>
            <Field label="Walk-in ID">
              <span className="font-mono">{w.reference}</span>
            </Field>
            <Field label="Vehicle">{w.carLabel}</Field>
            <Field label="Battery capacity">{`${w.vehicle.batteryKwh} kWh`}</Field>
            <Field label="Station">{w.station.name}</Field>
            <Field label="Charger">{chargerText || "—"}</Field>
          </dl>
          <div className="grid gap-2 rounded-xl border border-line p-3">
            <p className="font-semibold">Charging requirements</p>
            <dl className="grid gap-2 sm:grid-cols-2">
              <Field label="Current battery level">{`${cur}%`}</Field>
              <Field label="Desired battery level">{`${tgt}%`}</Field>
              <Field label="Estimated energy">{typedEnergy !== null ? `${typedEnergy.toFixed(1)} kWh` : "—"}</Field>
              <Field label="Station tariff">{`${formatRupees(rate)}/kWh`}</Field>
              <Field label="Estimated charging cost">{typedEnergy !== null ? formatRupees(Math.round(typedEnergy * rate)) : "—"}</Field>
            </dl>
          </div>
          <p className="text-xs text-ink-muted">When charging is finished, you enter the energy actually delivered. The final cost is worked out from it.</p>
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === "complete"}
        title="Complete charging session"
        description="Enter the energy actually delivered. The driver is sent a payment request for the final cost, and the session is completed once they pay from their wallet."
        confirmLabel={usedValid ? "Complete and request payment" : "Complete charging session"}
        cancelLabel="Not yet"
        busy={busy}
        confirmDisabled={!usedValid}
        onConfirm={async () => {
          if (await run(() => finishWalkIn(w.id, usedKwh), "Payment requested from the driver.")) setDialog(null);
        }}
        onCancel={() => setDialog(null)}
      >
        <div className="grid gap-3">
          <div>
            <label htmlFor="consumed-kwh" className="mb-1 block text-sm font-semibold">
              Energy consumed (kWh)
            </label>
            <Input
              id="consumed-kwh"
              inputMode="decimal"
              value={consumed}
              onChange={(e) => setConsumed(e.target.value)}
              placeholder={energyKwh !== undefined ? `Estimated ${energyKwh}` : ""}
              error={consumed.trim() !== "" && !usedValid ? `Enter more than 0 and up to ${maxKwh} kWh.` : undefined}
            />
          </div>
          <div>
            <p className="mb-1 text-sm font-semibold">Tariff per kWh</p>
            <p className="rounded-xl border border-line bg-surface-hover px-3 py-2 text-sm">
              {formatRupees(rate)} <span className="text-ink-muted">· the price the driver was quoted</span>
            </p>
          </div>
          {usedValid && (
            <ul className="grid gap-1 rounded-xl border border-line p-3 text-sm">
              <li className="flex justify-between font-semibold">
                <span>Final charging cost</span>
                <span>{formatRupees(usedPaise)}</span>
              </li>
              <li className="flex justify-between">
                <span className="text-ink-secondary">
                  {usedKwh} kWh × {formatRupees(rate)}/kWh, the driver pays this from their wallet
                </span>
              </li>
              <li className="flex justify-between border-t border-line pt-1 font-semibold">
                <span>You earn once they pay</span>
                <span>{formatRupees(usedPaise)}</span>
              </li>
            </ul>
          )}
        </div>
      </ConfirmDialog>
    </div>
  );
}
