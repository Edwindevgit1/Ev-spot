/* What the server sends owners and admins about a payment (Phase 7d). The server decides who may do what and prices every amount; the client only shows it. */

export type CorrectionBlockedReason = "not_awaiting_payment" | "payment_in_progress" | "limit_reached" | (string & {});

export interface CorrectionEntry {
  at: string;
  /** The station's owner, or EV Spot support (an admin write-off; no reason or name is shared). */
  by: "owner" | "support" | (string & {});
  action: "energy_corrected" | "written_off" | (string & {});
  reason?: string;
  kwhBefore?: number;
  kwhAfter?: number;
  paiseBefore: number;
  paiseAfter: number;
}

export interface EnergyCorrectionInfo {
  canCorrect: boolean;
  blockedReason?: CorrectionBlockedReason;
  used: number;
  max: number;
  currentKwh?: number;
  currentPaise?: number;
  history: CorrectionEntry[];
}

export interface CorrectionPreview {
  currentKwh: number;
  currentPaise: number;
  proposedKwh: number;
  proposedPaise: number;
}

export type WriteOffBlockedReason = "payment_in_progress" | "prepaid_needs_review" | (string & {});

export interface AttentionItem {
  kind: "booking" | "walk_in";
  id: string;
  reference?: string;
  driverName: string;
  stationName: string;
  payment: { status: "unpaid" | "processing" | (string & {}); amountDuePaise: number; revision: number; corrections: number };
  awaitingSince: string;
  processingSince?: string;
  canWriteOff: boolean;
  writeOffBlockedReason?: WriteOffBlockedReason;
}

export interface AttentionList {
  items: AttentionItem[];
  truncated: boolean;
}
