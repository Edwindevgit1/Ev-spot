import { CalendarCheck, LoaderCircle } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { Button } from "../../../../components/ui/button";
import { APP_ROUTES } from "../../../../constants/appRoutes";
import { formatRupees } from "../../../../utils/money";
import type { AgentError } from "../../hooks/agentErrors";
import type { BookingAction } from "../../types";
import { proposalView } from "./booking";
import { CardShell, Fact, Note } from "./CardShell";
import { useExpired, useSecondsLeft } from "./freshness";
import { formatPowerKw, formatSlotDay, formatSlotTime, formatTariff } from "./format";

/** Booking times are India time in EV Spot (the server's own booking rules). */
const IST = "Asia/Kolkata";

export interface BookingProposalHandlers {
  onApprove: (actionId: string) => void;
  onReject: (actionId: string) => void;
  /** Prepares the same booking as a new request (the old one can never be approved again). */
  onReviewAgain: (actionId: string) => void;
}

interface Props extends BookingProposalHandlers {
  action: BookingAction;
  /** An Approve or Reject of this request is being sent. */
  op?: "approve" | "reject";
  /** Why the latest Approve or Reject was refused. */
  error?: AgentError;
  /** A "Review again" is being prepared. */
  reviewing?: boolean;
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const linkClass = "focus-ring font-semibold text-ink underline underline-offset-2";

/** The booking's details, all as the agent service read them from EV Spot when the request was made. */
function Details({ action }: { action: BookingAction }) {
  const b = action.booking;
  const time = `${formatSlotDay(b.slotDate)}, ${formatSlotTime(b.startsAt, IST)}${b.endsAt ? ` – ${formatSlotTime(b.endsAt, IST)}` : ""} IST`;
  return (
    <dl className="grid gap-1">
      <Fact label="Station">{b.stationName ?? "Station"}</Fact>
      <Fact label="Charger">{[b.chargerId, b.connectorType, b.powerKw !== undefined ? formatPowerKw(b.powerKw) : null].filter(Boolean).join(" · ") || `Charger ${b.chargerIndex + 1}`}</Fact>
      <Fact label="Time">{time}</Fact>
      <Fact label="Battery">{b.socCurrent !== undefined && b.socTarget !== undefined ? `${b.socCurrent}% → ${b.socTarget}%` : "The station enters it when charging starts"}</Fact>
      {b.energyKwh !== undefined && <Fact label="Energy (estimate)">{b.energyKwh} kWh</Fact>}
      {b.estimatedCostPaise !== undefined && (
        <Fact label="Charging cost (estimate)">
          {formatRupees(b.estimatedCostPaise)}
          {b.tariffPaisePerKwh !== undefined ? ` at ${formatTariff(b.tariffPaisePerKwh)}` : ""}, paid after charging
        </Fact>
      )}
      {b.bookingFeePaise !== undefined && <Fact label="Booking fee">{formatRupees(b.bookingFeePaise)}, taken from your wallet when you approve</Fact>}
      {action.wallet && (
        <Fact label="Wallet">
          {formatRupees(action.wallet.balancePaise)}
          {action.wallet.sufficient ? "" : " (not enough for the fee)"}
        </Fact>
      )}
    </dl>
  );
}

function Status({ children, busy = false, tone = "info" }: { children: ReactNode; busy?: boolean; tone?: "info" | "good" | "bad" }) {
  return (
    <p
      role="status"
      className={`flex items-start gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium ${tone === "good" ? "bg-available-bg text-available" : tone === "bad" ? "bg-offline-bg text-offline" : "bg-bg text-ink-secondary"}`}
    >
      {busy && <LoaderCircle className="mt-0.5 size-3.5 shrink-0 animate-spin" aria-hidden />}
      <span className="min-w-0 flex-1 break-words">{children}</span>
    </p>
  );
}

/**
 * One booking request, following its status as the agent service reports it. Approve and Reject are the only way a request is
 * sent or turned down (typed chat never does it), and are offered only while it waits for the driver and its deadline has
 * not passed. Nothing here says "confirmed" unless EV Spot does: a new booking is a request until the station confirms it.
 */
export function BookingProposalCard({ action, op, error, reviewing = false, onApprove, onReject, onReviewAgain }: Props) {
  const expired = useExpired(action.status === "proposed" ? action.expiresAt : null);
  const secondsLeft = useSecondsLeft(action.expiresAt);
  const view = proposalView(action, { op, expired });
  const title = action.booking.stationName ? `Booking request: ${action.booking.stationName}` : "Booking request";
  // A request without battery levels cannot be prepared again from the card: the driver says the date and time again.
  const reviewAgain =
    action.booking.socCurrent === undefined ? (
      <Note>To try again, tell me the date and time again.</Note>
    ) : (
      <Button size="sm" variant="secondary" isLoading={reviewing} loadingText="Checking…" onClick={() => onReviewAgain(action.id)}>
        Review again
      </Button>
    );
  const bookingsLink = (
    <Link to={APP_ROUTES.USER.BOOKINGS} className={linkClass}>
      My bookings
    </Link>
  );

  let body: ReactNode;
  switch (view) {
    case "review":
    case "processing":
      body = (
        <>
          <Details action={action} />
          {action.notice && <Note>{action.notice}</Note>}
          <Note>The station must confirm: approving sends a request, it is not confirmed yet. The slot can still be taken before you approve.</Note>
          {action.wallet && !action.wallet.sufficient && (
            <Note>
              Your wallet may not cover the booking fee.{" "}
              <Link to={APP_ROUTES.USER.WALLET} className={linkClass}>
                Add money to your wallet
              </Link>
              .
            </Note>
          )}
          {view === "processing" ? (
            <Status busy>{op === "reject" ? "Rejecting…" : "Sending your booking request…"}</Status>
          ) : (
            <p className="text-[0.6875rem] text-ink-muted" aria-live="off">
              Approve within {mmss(secondsLeft)}
            </p>
          )}
          {error && (
            <p role="alert" className="text-xs font-medium text-offline">
              {error.message}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={view === "processing"} onClick={() => onApprove(action.id)}>
              Approve
            </Button>
            <Button size="sm" variant="secondary" disabled={view === "processing"} onClick={() => onReject(action.id)}>
              Reject
            </Button>
          </div>
        </>
      );
      break;
    case "expired":
      body = (
        <>
          <Status>This request timed out. Nothing was booked. Review again to make a new request.</Status>
          {reviewAgain}
        </>
      );
      break;
    case "slot_taken":
      body = (
        <>
          <Status tone="bad">That slot was taken. Nothing was charged.</Status>
          <Note>Pick another slot from a free slots list.</Note>
        </>
      );
      break;
    case "details_changed":
      body = (
        <>
          <Status>Details changed since you reviewed them. Nothing was booked. Review the new request.</Status>
          {reviewAgain}
        </>
      );
      break;
    case "insufficient_balance":
      body = (
        <>
          <Status tone="bad">{action.failure?.message ?? "Your wallet balance is too low for the booking fee. Nothing was booked."}</Status>
          <Note>
            <Link to={APP_ROUTES.USER.WALLET} className={linkClass}>
              Add money to your wallet
            </Link>
            , then review again.
          </Note>
        </>
      );
      break;
    case "succeeded":
      body = (
        <>
          <Status tone="good">{action.result?.message ?? "Request sent. The station has not confirmed yet."}</Status>
          <Note>Follow it, or cancel it, in {bookingsLink}.</Note>
        </>
      );
      break;
    case "owner_decided":
      // The station's own decision, from EV Spot. The chat carries the options (another time here, or the next nearest station).
      body = (
        <>
          <Status tone="bad">{action.result?.message ?? "The station turned this booking down."}</Status>
          {action.result?.ownerReason && <Note>Their reason: {action.result.ownerReason}</Note>}
          <Note>Your options are in the chat: another time at this station, or the next nearest charging station.</Note>
        </>
      );
      break;
    case "unknown":
      // Never shown as a failure: the outcome is not known yet, and the agent service keeps checking it with EV Spot.
      body = (
        <>
          <Status busy>Checking whether your request went through… Don't send it again: this request is checked with EV Spot, and it is never booked twice.</Status>
          <Note>It will show here when EV Spot answers. You can also look in {bookingsLink}.</Note>
        </>
      );
      break;
    case "failed":
      // The agent service adds "Nothing was booked." only when that is certain (the failure happened before creation).
      body = (
        <>
          <Status tone="bad">{action.failure?.message ?? "The request did not go through."}</Status>
          <Note>Your bookings are in {bookingsLink}. To try again, pick a slot from a free slots list.</Note>
        </>
      );
      break;
    case "rejected":
      body = <Status>You rejected this request. Nothing was booked.</Status>;
      break;
    case "superseded":
      body = <Status>Replaced by a newer request. Nothing was booked from this one.</Status>;
      break;
    case "cancelled":
      body = <Status>Cancelled. Nothing was booked.</Status>;
      break;
  }

  return (
    <CardShell icon={CalendarCheck} title={title} subtitle="Booking request" className="max-w-[88%]">
      <div data-view={view} className="grid gap-2">
        {body}
      </div>
    </CardShell>
  );
}
