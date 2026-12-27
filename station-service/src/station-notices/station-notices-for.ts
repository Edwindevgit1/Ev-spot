import type { Notice } from "../clients/notification/notification.client";
import { STATION_NOTICES } from "../constants/messages";
import type { Station } from "../stations/domain/station";

/** A new decision has a new review time, also when it is the same decision again. */
export const newDecision = (station: Station) => station.reviewedAt !== undefined && station.reviewedAt?.getTime() !== station.noticed?.reviewedAt?.getTime();

/** What the owner has not been told about this station yet. Without a live plan, an approved station is not shown yet. */
export function stationNoticesFor(station: Station, hasLivePlan: boolean): Notice[] {
  const m = STATION_NOTICES;
  const before = station.noticed;
  const { id, ownerId: userId } = station;
  const notices: Notice[] = [];
  // An owner's edit sets the review back to pending and keeps the time, so it tells nobody.
  if (newDecision(station)) {
    const at = station.reviewedAt!.getTime();
    const words =
      station.reviewStatus === "approved"
        ? [m.REVIEW_APPROVED_TITLE, hasLivePlan ? m.REVIEW_APPROVED_BODY : m.REVIEW_APPROVED_NO_PLAN_BODY]
        : station.reviewStatus === "rejected"
          ? [m.REVIEW_REJECTED_TITLE, m.REVIEW_REJECTED_BODY]
          : station.reviewStatus === "needs_correction"
            ? [m.REVIEW_CORRECTION_TITLE, m.REVIEW_CORRECTION_BODY]
            : null;
    if (words) notices.push({ key: `s:${id}:r:${at}`, userId, title: words[0]!, body: words[1]! });
  }
  const answer = station.changeDecision;
  if (answer && answer.decidedAt.getTime() !== before?.changeDecidedAt?.getTime()) {
    const [title, body] = answer.decision === "approved" ? [m.CHANGE_APPROVED_TITLE, m.CHANGE_APPROVED_BODY] : [m.CHANGE_REJECTED_TITLE, m.CHANGE_REJECTED_BODY];
    notices.push({ key: `s:${id}:c:${answer.decidedAt.getTime()}`, userId, title, body });
  }
  if (!!before?.blocked !== !!station.blocked) {
    const [title, body] = station.blocked ? [m.BLOCKED_TITLE, `${m.BLOCKED_BODY} Reason: ${station.blockReason}`] : [m.UNBLOCKED_TITLE, m.UNBLOCKED_BODY];
    notices.push({ key: `s:${id}:b:${station.syncVersion}`, userId, title, body });
  }
  return notices;
}
