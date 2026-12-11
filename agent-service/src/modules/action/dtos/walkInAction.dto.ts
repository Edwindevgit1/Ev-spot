import type { IWalkInAction } from "../models/pendingAction.model.js";
import type { ActionStatus } from "../rules/actionState.js";
import { WALK_IN_FAILURE_TEXT, walkInResultMessage } from "../services/walkInErrors.js";

/**
 * A walk-in action as the web app sees it. Every figure was read from EV Spot when the proposal was made (the `display`
 * snapshot); none comes from the language model, and nothing is worked out here. `paramsHash` is what an approval must send
 * back. There is no fee, wallet balance, charger, slot or estimate: a walk-in has none until the owner reserves a charger and
 * charges, and what is paid is the exact energy afterwards. Address and distance are absent too: EV Spot's availability read,
 * which this is built from, does not return them.
 */
export interface WalkInActionDTO {
  id: string;
  kind: "walk_in";
  status: ActionStatus;
  createdAt: string;
  expiresAt: string;
  paramsHash: string;
  walkIn: {
    stationId: string;
    stationName?: string;
    stationCode?: string;
    carId: string;
    carLabel?: string;
    carConnectorType?: string;
    tariffPaisePerKwh?: number;
    ownerReportedStatus?: "available" | "busy" | "offline";
    chargers?: { total: number; recordedFree: number; compatible: number; recordedFreeCompatible: number };
    compatibleChargers?: { connectorType: string; powerKw?: number; current: "AC" | "DC"; recordedOccupancy: "free" | "in_use" | "reserved" }[];
    checkedAt?: string;
  };
  /** The walk-in EV Spot made, by reference: its id and the status EV Spot reported (a new request is `requested`, never more). */
  result?: { walkInId: string; walkInStatus: string; requestedAt?: string; message: string };
  /** Why it did not, or may not have, gone through. `message` is for the driver. */
  failure?: { stage: "before_create" | "after_unknown"; code: string; message: string };
  /** Things the driver should weigh before asking: never a refusal (the owner decides). Fixed wording, from the facts above. */
  warnings: string[];
  /** What approving does, in fixed wording. */
  notice: string;
  /** Always the same plain statement: EV Spot has no live reading of a charger. */
  availabilityNotice: string;
}

export const WALK_IN_NOTICE =
  "Approving sends a walk-in request to the station. Nothing is charged now. The station owner picks a charger and starts the session, and you pay the exact energy after charging. It is not confirmed until the owner accepts.";
export const WALK_IN_AVAILABILITY_NOTICE = "Availability is the owner's status and EV Spot's records of sessions and bookings, not a live reading from the charger.";

/** Weighed, not enforced: EV Spot still allows the request, and the owner decides. */
export function walkInWarnings(d: NonNullable<IWalkInAction["display"]>): string[] {
  const out: string[] = [];
  if (d.ownerReportedStatus !== "available") out.push(`The owner reports this station as ${d.ownerReportedStatus}. You can still ask: the owner decides.`);
  if (d.chargers.recordedFreeCompatible === 0) out.push("EV Spot has no free charger that fits your car recorded right now. You can still ask: the owner decides.");
  return out;
}

function failureMessage(a: IWalkInAction): string {
  const f = a.failure!;
  if (a.status === "outcome_unknown") return "Checking whether your request went through…";
  const text = f.message ?? WALK_IN_FAILURE_TEXT[f.code] ?? "The request did not go through.";
  return f.stage === "before_create" ? `${text} Nothing was requested.` : text;
}

export function toWalkInActionDTO(a: IWalkInAction): WalkInActionDTO {
  const d = a.display;
  return {
    id: String(a._id),
    kind: "walk_in",
    status: a.status,
    createdAt: a.createdAt.toISOString(),
    expiresAt: a.expiresAt.toISOString(),
    paramsHash: a.paramsHash,
    walkIn: {
      stationId: a.params.stationId,
      carId: a.params.carId,
      ...(d
        ? {
            stationName: d.stationName,
            ...(d.stationCode ? { stationCode: d.stationCode } : {}),
            carLabel: d.carLabel,
            carConnectorType: d.carConnectorType,
            tariffPaisePerKwh: d.tariffPaisePerKwh,
            ownerReportedStatus: d.ownerReportedStatus,
            chargers: { total: d.chargers.total, recordedFree: d.chargers.recordedFree, compatible: d.chargers.compatible, recordedFreeCompatible: d.chargers.recordedFreeCompatible },
            compatibleChargers: d.compatibleChargers.map((c) => ({
              connectorType: c.connectorType,
              ...(c.powerKw !== undefined ? { powerKw: c.powerKw } : {}),
              current: c.current,
              recordedOccupancy: c.recordedOccupancy,
            })),
            checkedAt: d.checkedAt.toISOString(),
          }
        : {}),
    },
    ...(a.result
      ? {
          result: {
            walkInId: a.result.walkInId,
            walkInStatus: a.result.walkInStatus,
            ...(a.result.requestedAt ? { requestedAt: a.result.requestedAt.toISOString() } : {}),
            message: walkInResultMessage(a.result.walkInStatus),
          },
        }
      : {}),
    ...(a.failure ? { failure: { stage: a.failure.stage, code: a.failure.code, message: failureMessage(a) } } : {}),
    warnings: d ? walkInWarnings(d) : [],
    notice: WALK_IN_NOTICE,
    availabilityNotice: WALK_IN_AVAILABILITY_NOTICE,
  };
}
