import { Footprints, LoaderCircle } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "../../../../components/ui/button";
import type { AgentError } from "../../hooks/agentErrors";
import type { WalkInAction } from "../../types";
import { CardShell, Fact, Note, OwnerStatus } from "./CardShell";
import { useExpired, useSecondsLeft } from "./freshness";
import { formatChecked, formatPowerKw, formatTariff, plural } from "./format";
import { RECORDED_OCCUPANCY, walkInView } from "./walkIn";

export interface WalkInProposalHandlers {
  onApprove: (actionId: string) => void;
  onReject: (actionId: string) => void;
  /** Prepares the same request as a new one (the old one can never be approved again). */
  onReviewAgain: (actionId: string) => void;
}

interface Props extends WalkInProposalHandlers {
  action: WalkInAction;
  /** An Approve or Reject of this request is being sent. */
  op?: "approve" | "reject";
  /** Why the latest Approve or Reject was refused. */
  error?: AgentError;
  /** A "Review again" is being prepared. */
  reviewing?: boolean;
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/** What the agent service read from EV Spot when the request was made. Nothing is worked out here and nothing is invented. */
function Details({ action }: { action: WalkInAction }) {
  const w = action.walkIn;
  const car = [w.carLabel, w.carConnectorType].filter(Boolean).join(" · ");
  return (
    <div className="grid gap-1.5">
      <dl className="grid gap-1">
        <Fact label="Station">{w.stationName ?? "Station"}</Fact>
        {car && <Fact label="Your car">{car}</Fact>}
        {w.tariffPaisePerKwh !== undefined && <Fact label="Price">{formatTariff(w.tariffPaisePerKwh)}, for the energy you use</Fact>}
        {w.chargers && (
          <Fact label="Chargers that fit">
            {plural(w.chargers.compatible, "charger")} of {w.chargers.total} · {w.chargers.recordedFreeCompatible} with no session or booking recorded
          </Fact>
        )}
      </dl>
      {w.ownerReportedStatus && <OwnerStatus status={w.ownerReportedStatus} />}
      {w.compatibleChargers && w.compatibleChargers.length > 0 && (
        <ul aria-label="Chargers that fit your car" className="grid gap-1">
          {w.compatibleChargers.map((c, i) => (
            <li key={i} className="grid gap-0.5 rounded-lg border border-line bg-bg px-2.5 py-1.5 text-xs">
              <span className="font-semibold">{[c.connectorType, c.powerKw !== undefined ? formatPowerKw(c.powerKw) : null, c.current].filter(Boolean).join(" · ")}</span>
              <span className="text-ink-secondary">{RECORDED_OCCUPANCY[c.recordedOccupancy]}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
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
 * One walk-in request, following its status as the agent service reports it. Approve and Reject are the only way it is sent or
 * turned down (typed chat never does it), and are offered only while it waits for the driver and its deadline has not passed.
 * A sent request is only ever "sent to the station": the owner still has to accept it, nothing is charging, and nothing here
 * says otherwise. The availability shown is EV Spot's records, never a live reading of a charger.
 */
export function WalkInProposalCard({ action, op, error, reviewing = false, onApprove, onReject, onReviewAgain }: Props) {
  const expired = useExpired(action.status === "proposed" || action.status === "outcome_unknown" ? action.expiresAt : null);
  const secondsLeft = useSecondsLeft(action.expiresAt);
  const view = walkInView(action, { op, expired });
  const name = action.walkIn.stationName;
  const reviewAgain = (
    <Button size="sm" variant="secondary" isLoading={reviewing} loadingText="Checking…" onClick={() => onReviewAgain(action.id)}>
      Review again
    </Button>
  );

  let body: ReactNode;
  switch (view) {
    case "review":
    case "processing":
      body = (
        <>
          <Details action={action} />
          {action.warnings.map((w) => (
            <Note key={w} tone="question">
              {w}
            </Note>
          ))}
          <Note>{action.notice}</Note>
          <Note>{action.availabilityNotice}</Note>
          {action.walkIn.checkedAt && <p className="text-[0.6875rem] text-ink-muted">Records checked {formatChecked(action.walkIn.checkedAt)}</p>}
          {view === "processing" ? (
            <Status busy>{op === "reject" ? "Rejecting…" : "Sending your walk-in request…"}</Status>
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
          <Status>This request timed out. Nothing was requested. Review again to make a new request.</Status>
          {reviewAgain}
        </>
      );
      break;
    case "details_changed":
      body = (
        <>
          <Status>{action.failure?.message ?? "The station's price changed since you reviewed it. Nothing was requested."} Review the new request.</Status>
          {reviewAgain}
        </>
      );
      break;
    case "unavailable":
      body = <Status tone="bad">{action.failure?.message ?? "The station can't take this walk-in request any more. Nothing was requested."}</Status>;
      break;
    case "already_active":
      body = (
        <>
          <Status tone="bad">{action.failure?.message ?? "You already have a walk-in in progress. Nothing was requested."}</Status>
          <Note>Your current walk-in is on the map.</Note>
        </>
      );
      break;
    case "succeeded":
      body = (
        <>
          <Status tone="good">{action.result?.message ?? "Request sent to the station. The owner still has to accept it and choose the charger."}</Status>
          <Note>Follow it on the map: its card shows what the station does next.</Note>
        </>
      );
      break;
    case "unknown":
      // Never shown as a failure or as sent: the outcome is not known yet. After the deadline it is only looked up, and is
      // sent again only if the driver asks.
      body = !expired ? (
        <>
          <Status busy>Checking whether your request went through… Don't send it again: this request is checked with EV Spot, and it is never sent twice.</Status>
          <Note>It will show here, and on the map, when EV Spot answers.</Note>
        </>
      ) : (
        <>
          <Status busy={op === "approve"}>{op === "approve" ? "Sending your walk-in request…" : "We couldn't confirm your request reached the station. It won't be sent again unless you ask."}</Status>
          <Details action={action} />
          <Note>If it already arrived, sending again finds it and nothing is requested twice. If it didn't, the request is made now, at the station's current price.</Note>
          {error && (
            <p role="alert" className="text-xs font-medium text-offline">
              {error.message}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={op === "approve"} onClick={() => onApprove(action.id)}>
              Send again
            </Button>
          </div>
        </>
      );
      break;
    case "failed":
      // The agent service adds "Nothing was requested." only when that is certain (the failure happened before creation).
      body = <Status tone="bad">{action.failure?.message ?? "The request did not go through."}</Status>;
      break;
    case "rejected":
      body = <Status>You rejected this request. Nothing was requested.</Status>;
      break;
    case "superseded":
      body = <Status>Replaced by a newer request. Nothing was requested from this one.</Status>;
      break;
    case "cancelled":
      body = <Status>Cancelled. Nothing was requested.</Status>;
      break;
  }

  return (
    <CardShell icon={Footprints} title={name ? `Walk-in request: ${name}` : "Walk-in request"} subtitle="Charging now, no booking" className="max-w-[88%]">
      <div data-view={view} className="grid gap-2">
        {body}
      </div>
    </CardShell>
  );
}
