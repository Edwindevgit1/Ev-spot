import { Link } from "react-router";
import { Button } from "../../../components/ui/button";
import { APP_ROUTES } from "../../../constants/appRoutes";
import type { ChargingInfo, PaymentInfo } from "../../../types/sessionStatus.types";
import { istDateTime } from "../../booking/constants/format";
import { chargingView, displayedDue, formatRupees, NO_LIVE_DATA, resolvePayment } from "../energyPayment";

/** The driver's energy payment for one booking or walk-in. Shows the server's status and amounts; the Pay button exists only when the server says a payment is due. */
export interface DriverPaymentProps {
  sessionStatus: string;
  payment?: PaymentInfo;
  /** Only for a server that sends no payment block yet. */
  legacyDuePaise?: number;
  balancePaise: number | null;
  /** This session is being paid right now. */
  paying: boolean;
  /** Any session is being paid: no second payment starts. */
  locked: boolean;
  /** The amount was shown as this before the server said it changed. */
  changedFromPaise?: number;
  /** The server refused the last payment for lack of funds. */
  insufficient?: boolean;
  onPay: (displayedPaise: number) => void;
}

export function DriverPayment(p: DriverPaymentProps) {
  const view = resolvePayment({ sessionStatus: p.sessionStatus, payment: p.payment, legacyDuePaise: p.legacyDuePaise });
  if (!view) return null;
  const due = displayedDue(view);
  const short = view.kind === "unpaid" && due !== undefined && ((p.balancePaise !== null && p.balancePaise < due) || !!p.insufficient);
  return (
    <div className="grid gap-2 rounded-xl border border-line bg-accent-tint p-3 text-sm" data-testid="driver-payment" data-payment-status={view.kind}>
      {view.kind === "unpaid" && (
        <>
          <p>
            <span className="text-ink-secondary">Energy payment: unpaid.</span> <span className="font-semibold">Pay {formatRupees(view.amountDuePaise)} to complete your session.</span>
          </p>
          {p.changedFromPaise !== undefined && p.changedFromPaise !== view.amountDuePaise && (
            <p role="status" className="text-ink-secondary">
              The amount changed from {formatRupees(p.changedFromPaise)} to {formatRupees(view.amountDuePaise)}. Nothing was taken.
            </p>
          )}
          {short && (
            <p className="text-ink-secondary">
              {p.balancePaise !== null ? `Your wallet has ${formatRupees(p.balancePaise)}. ` : "Your wallet balance is too low. "}
              <Link to={APP_ROUTES.USER.WALLET} className="font-semibold underline">
                Add money
              </Link>{" "}
              to pay.
            </p>
          )}
          {view.canPay && (
            <div>
              <Button size="sm" isLoading={p.paying} disabled={p.locked || short} onClick={() => p.onPay(view.amountDuePaise)}>
                Pay {formatRupees(view.amountDuePaise)} from wallet
              </Button>
            </div>
          )}
        </>
      )}
      {view.kind === "processing" && (
        <p>
          <span className="font-semibold">Energy payment: processing.</span> {formatRupees(view.amountDuePaise)} is being taken from your wallet. Check back in a moment.
        </p>
      )}
      {view.kind === "paid" && (
        <p>
          <span className="font-semibold">Energy payment: paid.</span> {formatRupees(view.amountPaidPaise)} paid.
        </p>
      )}
      {view.kind === "written_off" && (
        <p>
          <span className="font-semibold">Energy payment: closed by EV Spot support.</span>{" "}
          {view.amountWrittenOffPaise !== undefined ? `${formatRupees(view.amountWrittenOffPaise)} was written off. ` : ""}You were not charged for the energy.
        </p>
      )}
      {view.kind === "not_due" && (
        <p>
          <span className="font-semibold">Energy payment: not due yet.</span> It is due once charging has finished.
        </p>
      )}
      {view.kind === "unknown" && <p>The payment status could not be shown. Refresh to check it. You cannot pay from here until it can be shown.</p>}
    </div>
  );
}

/** What the station recorded about charging. Never live: no percentage, power or time left is shown, and an estimate is never called delivered. */
export function ChargingInfoPanel({ charging }: { charging?: ChargingInfo }) {
  const v = chargingView(charging);
  if (!v) return null;
  return (
    <div className="grid gap-1 rounded-xl border border-line p-3 text-sm" data-testid="charging-info" data-charging-state={v.state}>
      <p className="font-semibold">{v.headline}</p>
      {v.startedAt && <p className="text-ink-secondary">Started {istDateTime(v.startedAt)}</p>}
      {v.finishedAt && <p className="text-ink-secondary">Finished {istDateTime(v.finishedAt)}</p>}
      {v.estimate && (
        <p className="text-ink-secondary">
          Estimated energy needed: {v.estimate.energy}
          {v.estimate.levels ? ` (${v.estimate.levels})` : ""}. <span data-testid="estimate-source">{v.estimate.sourceLabel}.</span>
        </p>
      )}
      {v.delivered && (
        <p>
          Energy delivered: <span className="font-semibold">{v.delivered.energy}</span>. <span className="text-ink-secondary">{v.delivered.sourceLabel}.</span>
        </p>
      )}
      {(v.state === "charging" || v.state === "finished") && <p className="text-xs text-ink-muted">{NO_LIVE_DATA}</p>}
    </div>
  );
}
