import { ArrowLeft, Check, Flag, Mail, Phone } from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useLocation, useParams } from "react-router";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { BatteryStack, type BatteryStage } from "../../../components/ui/battery-stack";
import { Button } from "../../../components/ui/button";
import { ChatLink } from "../../chat/components/ChatLink";
import { RestrictedBadge } from "../../subscription/components/OwnerAccess";
import { useOwnerAccess } from "../../subscription/hooks/useOwnerAccess";
import { Card } from "../../../components/ui/card";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { EnergyCorrection } from "../../payment/components/EnergyCorrection";
import { previewCorrection, sendCorrection } from "../../payment/services/payment.service";
import { Input, Select, Textarea } from "../../../components/ui/form";
import { PageHeading } from "../../../components/ui/page-heading";
import { notify } from "../../../lib/notify";
import { cn } from "../../../lib/utils";
import { parseApiError } from "../../../utils/apiError";
import { formatRupees } from "../../../utils/money";
import { istDate, istDateTime, istTime } from "../../../utils/dates";
import { ChargingProgress } from "../../charging/components/ChargingProgress";
import { PAYMENT_STATUS_LABEL, type BookingStatus } from "../services/booking.service";
import { BookingStatusBadge } from "./OwnerBookings";
import {
  approveBookingCancellation,
  cancelOwnerBooking,
  completeOwnerBooking,
  confirmOwnerBooking,
  getOwnerBooking,
  rejectBookingCancellation,
  rejectOwnerBooking,
  reportBookingIssue,
  startOwnerBooking,
  type IssueKind,
  type OwnerBookingDetail as Detail,
} from "../services/ownerBooking.service";

const MIN_NOTE = 3;

const ISSUE_LABEL: Record<IssueKind, string> = { charger_malfunction: "Charger malfunction", other: "Other issue" };
const ISSUE_STATES: Detail["status"][] = ["confirmed", "ongoing", "awaiting_payment", "completed"];
const REFUND_LABEL = { none: "Nothing refunded", partial: "Partly refunded", full: "Fully refunded" } as const;

/** A label and a value, stacked. Used inside dialogs. */
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-ink-muted">{label}</dt>
      <dd className="break-words font-medium">{children}</dd>
    </div>
  );
}

/** A card with a title and rows. The label sits on the left and the value on the right, so a column reads like a list. */
function InfoCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card className="grid gap-3">
      <p className="text-lg font-semibold">{title}</p>
      <dl className="divide-y divide-line text-sm">{children}</dl>
    </Card>
  );
}

function Row({ label, children, strong }: { label: string; children: React.ReactNode; strong?: boolean }) {
  return (
    <div className={cn("flex items-start justify-between gap-4 py-2.5", strong && "font-semibold")}>
      <dt className="shrink-0 text-ink-muted">{label}</dt>
      <dd className="min-w-0 break-words text-right font-medium">{children}</dd>
    </div>
  );
}

/** An ID or reference: small, monospace, and allowed to wrap. */
const Mono = ({ children }: { children: React.ReactNode }) => <span className="break-all font-mono text-xs">{children}</span>;

/** The life of a booking, in four steps. Cancelled and rejected bookings leave it, so it is not shown for them. */
const STEP_OF: Partial<Record<BookingStatus, number>> = { pending: 0, confirmed: 1, ongoing: 2, awaiting_payment: 3, completed: 3 };

function Progress({ b }: { b: Detail }) {
  const current = STEP_OF[b.status];
  if (current === undefined) return null;
  const finished = b.status === "completed";
  const steps = [
    { label: "Requested", at: b.booking.bookedAt },
    { label: "Confirmed", at: b.timeline.confirmedAt },
    { label: "Charging", at: b.timeline.startedAt },
    { label: b.status === "awaiting_payment" ? "Awaiting payment" : "Paid and completed", at: b.timeline.completedAt },
  ];
  return (
    <Card className="!p-4">
      <ol className="grid grid-cols-2 gap-4 sm:grid-cols-4" aria-label="Booking progress">
        {steps.map((st, i) => {
          const done = i < current || finished;
          const active = i === current && !finished;
          return (
            <li key={st.label} className="flex items-start gap-2.5" aria-current={active ? "step" : undefined}>
              <span
                className={cn(
                  "mt-0.5 grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold",
                  done ? "bg-[var(--sage)] text-[var(--forest)]" : active ? "border-2 border-[var(--sage)] text-ink" : "border border-line text-ink-muted",
                )}
              >
                {done ? <Check className="size-3.5" aria-hidden /> : i + 1}
              </span>
              <span className="min-w-0">
                <span className={cn("block text-sm", done || active ? "font-semibold" : "text-ink-muted")}>{st.label}</span>
                <span className="block text-xs text-ink-muted">{st.at && (done || active) ? istDateTime(st.at) : "—"}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

type Dialog = null | "reject" | "cancelBooking" | "issue" | "start" | "complete" | "approveCancel" | "rejectCancel";

/** One booking in full: customer, vehicle, booking and payment details, plus what the owner can do next. */
export default function OwnerBookingDetail() {
  const { id = "" } = useParams();
  const location = useLocation();
  const [b, setB] = useState<Detail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const access = useOwnerAccess();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [reason, setReason] = useState("");
  const [issueKind, setIssueKind] = useState<IssueKind>("charger_malfunction");
  const [issueNote, setIssueNote] = useState("");
  const [consumed, setConsumed] = useState("");
  /** The battery level the charger reports while charging, when a charger is connected. */
  const [liveLevel, setLiveLevel] = useState<number>();
  /** The battery levels on arrival, typed in when starting. */
  const [socNow, setSocNow] = useState("");
  const [socWanted, setSocWanted] = useState("");
  const [decisionNote, setDecisionNote] = useState("");

  useEffect(() => {
    let cancelled = false;
    getOwnerBooking(id)
      .then((d) => !cancelled && setB(d))
      .catch((e) => !cancelled && setLoadError(parseApiError(e).message));
    return () => {
      cancelled = true;
    };
  }, [id]);

  /** Runs one owner action, shows the result, and replaces the booking with the server's copy. */
  const run = async (action: () => Promise<Detail>, success: string): Promise<boolean> => {
    setBusy(true);
    try {
      setB(await action());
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
    <Link to={APP_ROUTES.USER.OWNER_BOOKINGS} state={location.state} className="inline-flex items-center gap-2 text-sm text-ink-secondary hover:text-ink">
      <ArrowLeft className="size-4" aria-hidden /> Back to bookings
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
  if (!b)
    return (
      <div className="grid gap-6">
        {back}
        <p role="status" className="text-sm text-ink-secondary">
          Loading booking…
        </p>
      </div>
    );

  const p = b.payment;
  const now = Date.now();
  // The owner starts when the customer arrives, even before the slot begins. Only a slot that has ended is too late.
  const ended = now >= new Date(b.booking.endsAt).getTime();
  const canStart = !ended && !b.cancellationOpen;
  const levels = { socCurrent: Number(socNow), socTarget: Number(socWanted) };
  const levelsValid = socNow.trim() !== "" && socWanted.trim() !== "" && levels.socCurrent >= 0 && levels.socCurrent < levels.socTarget && levels.socTarget <= 100;

  // What completing the session would do, from the energy typed in. The server works it out again.
  // The most the car can take is what its battery holds. The tariff is the one the driver booked at.
  const maxKwh = b.charging.batteryKwh ?? b.booking.energyKwh;
  const rate = p.tariffPaisePerKwh;
  const usedKwh = Number(consumed);
  const usedValid = consumed.trim() !== "" && Number.isFinite(usedKwh) && usedKwh >= 0 && usedKwh <= maxKwh;
  const usedPaise = usedValid ? Math.round(usedKwh * rate) : 0;

  const c = b.charging;
  // Cancelled and rejected bookings never charge, so no battery is drawn for them.
  const STAGE: Partial<Record<BookingStatus, BatteryStage>> = {
    pending: "booked",
    confirmed: "booked",
    ongoing: "charging",
    awaiting_payment: "charged",
    completed: "charged",
    written_off: "charged",
  };
  const stage = STAGE[b.status];
  // The level reached is worked out from the energy delivered. Without it, or the battery size, the target is shown.
  const reached = c.socCurrent !== undefined && c.batteryKwh && b.payment.consumedKwh !== undefined ? Math.min(100, c.socCurrent + (b.payment.consumedKwh / c.batteryKwh) * 100) : undefined;

  // What the session is expected to take, from the levels typed in. The server works it out again.
  const startKwh = levelsValid && c.batteryKwh !== undefined ? Math.round(c.batteryKwh * (levels.socTarget - levels.socCurrent)) / 100 : undefined;
  const veh = b.vehicle;
  const chargerKind = b.booking.chargerType
    ? [b.booking.chargerType, b.booking.chargerConnector, b.booking.chargerPowerKw !== undefined ? `${b.booking.chargerPowerKw} kW` : undefined].filter(Boolean).join(" · ")
    : undefined;
  const totalSoFar = p.amountPaise + (p.consumedPaise ?? 0) - p.refundedPaise;
  const feeOnly = b.status === "cancelled" || b.status === "rejected";

  return (
    <div className="grid gap-6">
      {back}
      <PageHeading
        eyebrow="Booking"
        title={<span className="font-mono">{b.reference}</span>}
        description={`${b.booking.stationName}${b.booking.chargerId ? ` · ${b.booking.chargerId}` : ""} · ${istDate(b.booking.startsAt)}, ${istTime(b.booking.startsAt)} – ${istTime(b.booking.endsAt)}`}
      />

      <div className="flex flex-wrap items-center gap-2">
        <BookingStatusBadge status={b.status} />
        {b.cancellationOpen && <span className="rounded-full bg-[var(--status-busy-bg)] px-2.5 py-0.5 text-xs font-semibold text-[var(--status-busy)]">Cancellation requested</span>}
        <span className="rounded-full border border-line px-2.5 py-0.5 text-xs font-semibold text-ink-secondary">{PAYMENT_STATUS_LABEL[p.status]}</span>
        {b.rescheduledFrom && <span className="rounded-full bg-[var(--status-busy-bg)] px-2.5 py-0.5 text-xs font-semibold text-[var(--status-busy)]">Rescheduled</span>}
        <ChatLink kind="booking" sessionId={b.id} status={b.status} label="Message driver" className="ml-auto" />
      </div>

      <Progress b={b} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        {/* What to do next and the money come first on a phone, and sit to the right on a wide screen. */}
        <aside className="grid gap-6 lg:col-start-2 lg:row-start-1 lg:sticky lg:top-6">
          <Card className="grid gap-4">
            <p className="text-lg font-semibold">Next step</p>
            {stage && <BatteryStack stage={stage} from={c.socCurrent} to={c.socTarget} level={stage === "charging" ? liveLevel : stage === "charged" ? reached : undefined} />}
            {b.status === "pending" && (
              <>
                <p className="text-sm text-ink-secondary">
                  Accept this booking? {b.customer.name} has paid the {formatRupees(p.amountPaise)} booking fee. If you reject it, the fee is refunded.
                </p>
                <div className="flex flex-wrap gap-3">
                  {access && !access.receiveBookings && <RestrictedBadge />}
                  <Button isLoading={busy} disabled={access?.receiveBookings !== true} onClick={() => run(() => confirmOwnerBooking(b.id), "Booking confirmed.")}>
                    Confirm booking
                  </Button>
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setReason("");
                      setDialog("reject");
                    }}
                  >
                    Reject booking
                  </Button>
                </div>
              </>
            )}
            {b.status === "confirmed" && b.cancellationOpen && b.cancellation && (
              <>
                <p className="text-sm text-ink-secondary">
                  The driver asked to cancel within 2 hours of the slot: <span className="font-semibold text-ink">“{b.cancellation.reason}”</span>
                </p>
                <ul className="list-disc pl-5 text-sm text-ink-secondary">
                  <li>
                    <span className="font-semibold text-ink">Approve:</span> the driver is refunded the {formatRupees(p.bookingFeePaise)} booking fee. You earn nothing.
                  </li>
                  <li>
                    <span className="font-semibold text-ink">Reject:</span> you keep the {formatRupees(p.bookingFeePaise)} booking fee. The booking is cancelled.
                  </li>
                  <li>No answer before the slot begins counts as approved.</li>
                </ul>
                <div className="flex flex-wrap gap-3">
                  <Button
                    isLoading={busy}
                    onClick={() => {
                      setDecisionNote("");
                      setDialog("approveCancel");
                    }}
                  >
                    Approve cancellation
                  </Button>
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setDecisionNote("");
                      setDialog("rejectCancel");
                    }}
                  >
                    Reject cancellation
                  </Button>
                </div>
              </>
            )}
            {b.status === "confirmed" && !b.cancellationOpen && (
              <>
                <p className="text-sm text-ink-secondary">
                  {ended ? "The slot has ended, so charging can no longer be started for it." : "Start charging when the customer arrives. You do not need to wait for the slot time."}
                </p>
                <div className="flex flex-wrap gap-3">
                  {access && !access.startSessions && <RestrictedBadge />}
                  <Button
                    disabled={!canStart || busy || access?.startSessions !== true}
                    onClick={() => {
                      // The current level is left empty so it is read from the car, not carried over from the booking.
                      setSocNow("");
                      setSocWanted(b.charging.socTarget === undefined ? "" : String(b.charging.socTarget));
                      setDialog("start");
                    }}
                  >
                    Start charging
                  </Button>
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      setReason("");
                      setDialog("cancelBooking");
                    }}
                  >
                    Cancel booking
                  </Button>
                </div>
                <p className="text-xs text-ink-muted">If you cannot honour this booking, cancel it. The driver is refunded the booking fee and sees your reason.</p>
              </>
            )}
            {b.status === "ongoing" && (
              <>
                <ChargingProgress kind="booking" sessionId={b.id} audience="owner" onLevel={setLiveLevel} onRecorded={() => void getOwnerBooking(b.id).then(setB, () => undefined)} />
                <p className="text-sm text-ink-secondary">
                  Charging since {b.timeline.startedAt ? istTime(b.timeline.startedAt) : "—"}. When it is finished, enter the energy delivered. The driver then pays for it.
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
            {b.status === "awaiting_payment" && (
              <p className="text-sm text-ink-secondary">
                {b.customer.name} was asked to pay <span className="font-semibold text-ink">{formatRupees(p.energyDuePaise ?? 0)}</span> for {p.consumedKwh ?? 0} kWh. The session is completed, and you
                are paid, once they pay.
              </p>
            )}
            {b.status === "completed" && (
              <p className="text-sm text-ink-secondary">
                Completed. {p.consumedKwh ?? 0} kWh delivered, charged {b.timeline.startedAt ? istTime(b.timeline.startedAt) : "—"} to {b.timeline.completedAt ? istTime(b.timeline.completedAt) : "—"}.
                You earned {formatRupees(p.ownerEarnedPaise ?? 0)}.
              </p>
            )}
            {b.status === "written_off" && (
              <p className="text-sm text-ink-secondary">
                <span className="font-semibold text-ink">Closed by support.</span> The unpaid energy was written off by EV Spot support. The driver was not charged for it.
              </p>
            )}
            {b.status === "cancelled" && (
              <p className="text-sm text-ink-secondary">
                <span className="font-semibold text-ink">Cancelled.</span> {b.statusNote ?? ""}
                {b.timeline.cancelledAt && ` (${istDateTime(b.timeline.cancelledAt)})`} The driver was refunded {formatRupees(p.refundedPaise)}
                {(p.ownerEarnedPaise ?? 0) > 0 && `, and you kept the ${formatRupees(p.ownerEarnedPaise ?? 0)} booking fee`}.
              </p>
            )}
            {b.status === "rejected" && (
              <p className="text-sm text-ink-secondary">
                <span className="font-semibold text-ink">Rejected.</span> {b.statusNote ?? "No reason given."}
                {b.timeline.rejectedAt && ` (${istDateTime(b.timeline.rejectedAt)})`} The driver was refunded {formatRupees(p.refundedPaise)}.
              </p>
            )}
            {ISSUE_STATES.includes(b.status) && (
              <div className="border-t border-line pt-3">
                <Button
                  variant="outline"
                  size="sm"
                  leftIcon={<Flag className="size-4" />}
                  disabled={busy}
                  onClick={() => {
                    setIssueNote("");
                    setIssueKind("charger_malfunction");
                    setDialog("issue");
                  }}
                >
                  Report issue
                </Button>
              </div>
            )}
          </Card>

          <InfoCard title="Payment">
            <Row label="Booking fee">
              {formatRupees(p.bookingFeePaise)} <span className="font-normal text-ink-muted">· paid when booked</span>
            </Row>
            {!feeOnly && (p.consumedPaise !== undefined || c.socCurrent !== undefined) && (
              <Row label={p.consumedPaise !== undefined ? "Charging cost" : "Charging cost (estimated)"}>
                {p.consumedPaise !== undefined ? formatRupees(p.consumedPaise) : formatRupees(p.estimatedCostPaise)}
                <span className="block text-xs font-normal text-ink-muted">
                  {p.consumedKwh !== undefined ? `${p.consumedKwh} kWh delivered` : `${c.estimatedEnergyKwh} kWh`} × {formatRupees(p.tariffPaisePerKwh)}/kWh
                </span>
              </Row>
            )}
            {!feeOnly && (
              <Row label={b.status === "completed" ? "Total paid" : "Total"} strong>
                {b.status === "awaiting_payment" ? (
                  <>
                    {formatRupees(p.amountPaise)} paid · {formatRupees(p.energyDuePaise ?? 0)} due
                  </>
                ) : b.status === "written_off" ? (
                  <>{formatRupees(p.amountPaise)} paid · energy written off</>
                ) : b.status === "completed" ? (
                  formatRupees(totalSoFar)
                ) : (
                  <>{formatRupees(p.amountPaise)} paid so far</>
                )}
              </Row>
            )}
            {p.refundedPaise > 0 && <Row label="Refunded to the driver">{formatRupees(p.refundedPaise)}</Row>}
            {(p.ownerEarnedPaise ?? 0) > 0 && (
              <Row label="You earned">
                {formatRupees(p.ownerEarnedPaise ?? 0)}{" "}
                <Link to={APP_ROUTES.USER.OWNER_WALLET} className="ml-1 text-xs font-semibold underline">
                  Wallet
                </Link>
              </Row>
            )}
            <EnergyCorrection
              info={b.energyCorrection}
              preview={(kwh) => previewCorrection("booking", b.id, kwh)}
              submit={async (kwh, reason) => setB(await sendCorrection<Detail>("booking", b.id, kwh, reason))}
              onStale={() => void getOwnerBooking(b.id).then(setB, () => undefined)}
            />
            <Row label="Paid with">
              <span className="capitalize">{p.method}</span>
            </Row>
            <Row label="Payment status">
              {PAYMENT_STATUS_LABEL[p.status]}
              {p.refundStatus !== "none" && <span className="block text-xs font-normal text-ink-muted">{REFUND_LABEL[p.refundStatus]}</span>}
            </Row>
          </InfoCard>

          {(p.transactionId || p.energyPaymentTransactionId || p.refundTransactionId) && (
            <details className="rounded-2xl border border-line px-4 py-3 text-sm">
              <summary className="cursor-pointer font-semibold">Transaction IDs</summary>
              <dl className="mt-2 divide-y divide-line">
                {p.transactionId && (
                  <Row label="Booking fee">
                    <Mono>{p.transactionId}</Mono>
                  </Row>
                )}
                {p.energyPaymentTransactionId && (
                  <Row label="Energy payment">
                    <Mono>{p.energyPaymentTransactionId}</Mono>
                  </Row>
                )}
                {p.refundTransactionId && (
                  <Row label="Refund">
                    <Mono>{p.refundTransactionId}</Mono>
                  </Row>
                )}
              </dl>
            </details>
          )}
        </aside>

        <div className="grid gap-6 lg:col-start-1 lg:row-start-1">
          <InfoCard title="Customer">
            <Row label="Name">{b.customer.name}</Row>
            <Row label="Phone">
              {b.customer.phone ? (
                <a href={`tel:${b.customer.phone}`} className="inline-flex items-center gap-1.5 underline">
                  <Phone className="size-3.5" aria-hidden />
                  {b.customer.phone}
                </a>
              ) : (
                <span className="font-normal text-ink-muted">Not provided</span>
              )}
            </Row>
            <Row label="Email">
              {b.customer.email ? (
                <a href={`mailto:${b.customer.email}`} className="inline-flex items-center gap-1.5 break-all underline">
                  <Mail className="size-3.5 shrink-0" aria-hidden />
                  {b.customer.email}
                </a>
              ) : (
                "—"
              )}
            </Row>
            <Row label="Customer ID">
              <Mono>{b.customer.id}</Mono>
            </Row>
          </InfoCard>

          <Card className="grid gap-1">
            <p className="mb-2 text-lg font-semibold">Vehicle and charging request</p>
            <dl className="divide-y divide-line text-sm">
              {veh ? (
                <>
                  <Row label="Car">{veh.nickname}</Row>
                  <Row label="Registration">{veh.registrationNumber ?? <span className="font-normal text-ink-muted">Not provided</span>}</Row>
                  <Row label="Connector">{veh.connectorType}</Row>
                  <Row label="Battery capacity">{veh.batteryKwh !== undefined ? `${veh.batteryKwh} kWh` : <span className="font-normal text-ink-muted">Not provided</span>}</Row>
                </>
              ) : (
                <Row label="Car">{b.carLabel}</Row>
              )}
            </dl>
            <dl className="divide-y divide-line border-t border-line text-sm">
              <Row label="Estimated energy">{c.socCurrent === undefined ? "Set when charging starts" : `${c.estimatedEnergyKwh} kWh`}</Row>
              <Row label="Station tariff">{formatRupees(c.tariffPaisePerKwh)}/kWh</Row>
              <Row label="Estimated cost" strong>
                {c.socCurrent === undefined ? "—" : formatRupees(c.estimatedCostPaise)}
              </Row>
            </dl>
          </Card>

          <InfoCard title="Booking">
            <Row label="Date">{istDate(b.booking.startsAt)}</Row>
            <Row label="Time slot">
              {istTime(b.booking.startsAt)} – {istTime(b.booking.endsAt)} <span className="font-normal text-ink-muted">({b.booking.durationMinutes} min)</span>
            </Row>
            <Row label="Station">
              {b.booking.stationName}
              {b.booking.stationCode && <span className="font-normal text-ink-muted"> · {b.booking.stationCode}</span>}
            </Row>
            <Row label="Charger">
              {b.booking.chargerId ?? "—"}
              {chargerKind && <span className="block text-xs font-normal text-ink-muted">{chargerKind}</span>}
            </Row>
            <Row label="Booking ID">
              <Mono>{b.reference}</Mono>
            </Row>
            {b.rescheduledFrom && <Row label="Rescheduled from">{istDateTime(b.rescheduledFrom)}</Row>}
            <Row label="Booked on">{istDateTime(b.booking.bookedAt)}</Row>
          </InfoCard>

          {b.cancellation && (
            <Card className="grid gap-2 text-sm">
              <p className="text-lg font-semibold">Cancellation request</p>
              <p>
                <span className="text-ink-muted">Reason from the driver:</span> {b.cancellation.reason}
              </p>
              <p className="text-ink-muted">Asked on {istDateTime(b.cancellation.requestedAt)}</p>
              {b.cancellation.decision ? (
                <p>
                  <span className="font-semibold">{b.cancellation.decision === "approved" ? "Approved" : "Rejected"}</span>
                  {b.cancellation.decidedAt && ` on ${istDateTime(b.cancellation.decidedAt)}`}
                  {b.cancellation.auto && " automatically, because no one answered before the slot began"}
                  {b.cancellation.decisionNote && `: ${b.cancellation.decisionNote}`}
                </p>
              ) : (
                <p className="text-ink-secondary">Waiting for your decision.</p>
              )}
            </Card>
          )}

          {b.issues.length > 0 && (
            <Card className="grid gap-3">
              <p className="text-lg font-semibold">Reported issues</p>
              <ul className="divide-y divide-line">
                {b.issues.map((i, n) => (
                  <li key={n} className="py-3 text-sm">
                    <p className="font-semibold">
                      {ISSUE_LABEL[i.kind]} <span className="font-normal text-ink-muted">· {istDateTime(i.reportedAt)}</span>
                    </p>
                    <p className="text-ink-secondary">{i.note}</p>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={dialog === "reject"}
        title="Reject this booking?"
        description={`${b.customer.name} is refunded the ${formatRupees(p.amountPaise)} booking fee and sees your reason.`}
        confirmLabel="Reject booking"
        cancelLabel="Keep pending"
        busy={busy}
        confirmDisabled={reason.trim().length < MIN_NOTE}
        onConfirm={async () => {
          if (await run(() => rejectOwnerBooking(b.id, reason.trim()), "Booking rejected. The driver was refunded.")) setDialog(null);
        }}
        onCancel={() => setDialog(null)}
      >
        <label htmlFor="reject-reason" className="mb-1 block text-sm font-semibold">
          Reason (required)
        </label>
        <Textarea id="reject-reason" rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: the charger is under maintenance that day." />
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === "cancelBooking"}
        title="Cancel this booking?"
        description={`${b.customer.name} is refunded the ${formatRupees(p.amountPaise)} booking fee and sees your reason. You earn nothing from this booking.`}
        confirmLabel="Cancel booking"
        cancelLabel="Keep booking"
        busy={busy}
        confirmDisabled={reason.trim().length < MIN_NOTE}
        onConfirm={async () => {
          if (await run(() => cancelOwnerBooking(b.id, reason.trim()), "Booking cancelled. The driver was refunded.")) setDialog(null);
        }}
        onCancel={() => setDialog(null)}
      >
        <label htmlFor="cancel-booking-reason" className="mb-1 block text-sm font-semibold">
          Reason (required)
        </label>
        <Textarea id="cancel-booking-reason" rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: the charger needs urgent repair." />
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === "start"}
        title="Start charging"
        description="Check these details with the customer, then start the session."
        confirmLabel="Start charging session"
        cancelLabel="Not yet"
        busy={busy}
        confirmDisabled={!levelsValid}
        onConfirm={async () => {
          if (await run(() => startOwnerBooking(b.id, levels), "Charging started.")) setDialog(null);
        }}
        onCancel={() => setDialog(null)}
      >
        <div className="grid gap-4 text-sm">
          <dl className="grid gap-3 sm:grid-cols-2">
            <Field label="Customer name">{b.customer.name}</Field>
            <Field label="Booking ID">
              <span className="font-mono">{b.reference}</span>
            </Field>
            <Field label="Vehicle">{b.vehicle ? `${b.vehicle.nickname}${b.vehicle.registrationNumber ? ` · ${b.vehicle.registrationNumber}` : ""}` : b.carLabel}</Field>
            <Field label="Battery capacity">{b.charging.batteryKwh !== undefined ? `${b.charging.batteryKwh} kWh` : "Not provided"}</Field>
            <Field label="Station">{b.booking.stationName}</Field>
            <Field label="Charger">
              {b.booking.chargerId ?? "—"}
              {b.booking.chargerType && <span className="text-ink-muted"> · {b.booking.chargerType}</span>}
              {b.booking.chargerConnector && <span className="text-ink-muted"> · {b.booking.chargerConnector}</span>}
              {b.booking.chargerPowerKw !== undefined && <span className="text-ink-muted"> · {b.booking.chargerPowerKw} kW</span>}
            </Field>
          </dl>
          <div className="grid gap-3 rounded-xl border border-line p-3">
            <p className="font-semibold">Battery levels now</p>
            <p className="text-xs text-ink-muted">
              {c.socCurrent === undefined
                ? "This booking was made without them. Ask the customer and enter both."
                : `When booking, the customer gave ${c.socCurrent}% → ${c.socTarget}%. Enter the current level on arrival and confirm the required one.`}
            </p>
            <div className="grid grid-cols-2 gap-3">
              <label className="grid gap-1">
                Current battery %
                <Input id="booking-soc-now" inputMode="numeric" value={socNow} onChange={(e) => setSocNow(e.target.value)} />
              </label>
              <label className="grid gap-1">
                Required battery %
                <Input id="booking-soc-target" inputMode="numeric" value={socWanted} onChange={(e) => setSocWanted(e.target.value)} />
              </label>
            </div>
            {socNow.trim() !== "" && socWanted.trim() !== "" && !levelsValid && <p role="alert">The required level must be above the current one, up to 100%.</p>}
            {startKwh !== undefined && (
              <dl className="grid gap-2 sm:grid-cols-2">
                <Field label="Estimated energy">{startKwh} kWh</Field>
                <Field label="Estimated charging cost">{formatRupees(Math.round(startKwh * rate))}</Field>
              </dl>
            )}
            <p className="text-xs text-ink-muted">Station tariff: {formatRupees(c.tariffPaisePerKwh)}/kWh</p>
          </div>
          <p className="text-xs text-ink-muted">When charging is finished, you enter the energy actually delivered. The final cost is worked out from it.</p>
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === "complete"}
        title="Complete charging session"
        description="Enter the energy actually delivered. The driver is sent a payment request for the final cost, and the session is completed once they pay from their wallet."
        confirmLabel={usedValid && usedPaise > 0 ? "Complete and request payment" : "Complete charging session"}
        cancelLabel="Not yet"
        busy={busy}
        confirmDisabled={!usedValid}
        onConfirm={async () => {
          if (await run(() => completeOwnerBooking(b.id, usedKwh), usedPaise > 0 ? "Payment requested from the driver." : "Charging completed.")) setDialog(null);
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
              placeholder={`Estimated ${b.charging.estimatedEnergyKwh}`}
              error={consumed.trim() !== "" && !usedValid ? `Enter 0 to ${maxKwh} kWh.` : undefined}
            />
          </div>
          <div>
            <p className="mb-1 text-sm font-semibold">Tariff per kWh</p>
            <p className="rounded-xl border border-line bg-surface-hover px-3 py-2 text-sm">
              {formatRupees(rate)} <span className="text-ink-muted">· the price the driver booked at</span>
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
              <li className="flex justify-between">
                <span className="text-ink-secondary">Booking fee already paid</span>
                <span>{formatRupees(p.bookingFeePaise)}</span>
              </li>
              <li className="flex justify-between border-t border-line pt-1 font-semibold">
                <span>You earn once they pay (booking fee + charging cost)</span>
                <span>{formatRupees(p.bookingFeePaise + usedPaise)}</span>
              </li>
            </ul>
          )}
        </div>
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === "approveCancel"}
        title="Approve this cancellation?"
        description={`${b.customer.name} is refunded the ${formatRupees(p.bookingFeePaise)} booking fee. You earn nothing from this booking.`}
        confirmLabel="Approve and refund"
        cancelLabel="Not yet"
        busy={busy}
        onConfirm={async () => {
          if (await run(() => approveBookingCancellation(b.id, decisionNote.trim() || undefined), "Cancellation approved. The driver was refunded.")) setDialog(null);
        }}
        onCancel={() => setDialog(null)}
      >
        <label htmlFor="approve-note" className="mb-1 block text-sm font-semibold">
          Note to the driver (optional)
        </label>
        <Textarea id="approve-note" rows={2} maxLength={300} value={decisionNote} onChange={(e) => setDecisionNote(e.target.value)} />
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === "rejectCancel"}
        title="Reject this cancellation?"
        description={`You keep the ${formatRupees(p.bookingFeePaise)} booking fee, and the driver is not refunded. The booking is then cancelled.`}
        confirmLabel="Reject and keep the fee"
        cancelLabel="Not yet"
        busy={busy}
        onConfirm={async () => {
          if (await run(() => rejectBookingCancellation(b.id, decisionNote.trim() || undefined), "Cancellation rejected. You kept the booking fee.")) setDialog(null);
        }}
        onCancel={() => setDialog(null)}
      >
        <label htmlFor="reject-cancel-note" className="mb-1 block text-sm font-semibold">
          Note to the driver (optional)
        </label>
        <Textarea id="reject-cancel-note" rows={2} maxLength={300} value={decisionNote} onChange={(e) => setDecisionNote(e.target.value)} />
      </ConfirmDialog>

      <ConfirmDialog
        open={dialog === "issue"}
        title="Report an issue"
        description="The note is saved on this booking and the driver is told."
        confirmLabel="Report issue"
        cancelLabel="Cancel"
        busy={busy}
        confirmDisabled={issueNote.trim().length < MIN_NOTE}
        onConfirm={async () => {
          if (await run(() => reportBookingIssue(b.id, issueKind, issueNote.trim()), "Issue reported.")) setDialog(null);
        }}
        onCancel={() => setDialog(null)}
      >
        <div className="grid gap-3">
          <div>
            <label htmlFor="issue-kind" className="mb-1 block text-sm font-semibold">
              Kind of issue
            </label>
            <Select
              id="issue-kind"
              value={issueKind}
              onChange={(e) => setIssueKind(e.target.value as IssueKind)}
              options={[
                { value: "charger_malfunction", label: "Charger malfunction" },
                { value: "other", label: "Other issue" },
              ]}
            />
          </div>
          <div>
            <label htmlFor="issue-note" className="mb-1 block text-sm font-semibold">
              What happened
            </label>
            <Textarea id="issue-note" rows={3} maxLength={500} value={issueNote} onChange={(e) => setIssueNote(e.target.value)} />
          </div>
        </div>
      </ConfirmDialog>
    </div>
  );
}
