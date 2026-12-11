import type { ChargingInfo, PaymentInfo } from "../../types/sessionStatus.types";
import { formatRupees } from "../wallet/services/wallet.service";

/*
 * What the driver is shown about a session's energy payment and charging (Phase 7d). Pure and display-only: the server decides the
 * status, the amounts and the revision (Phase 7b) and whether a payment can be taken. Nothing here prices anything, works out
 * who owes what, or guesses a missing value. A status or source this code does not know is shown as unknown and never offers a Pay.
 */

export type PaymentView =
  | { kind: "unpaid"; amountDuePaise: number; revision?: number; canPay: boolean }
  | { kind: "processing"; amountDuePaise: number; canPay: false }
  | { kind: "paid"; amountPaidPaise: number; canPay: false }
  | { kind: "written_off"; amountWrittenOffPaise?: number; canPay: false }
  | { kind: "not_due"; canPay: false }
  | { kind: "unknown"; canPay: false };

const validPaise = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n) && n >= 0;

/**
 * The payment to show, from the server's payment block. `canPay` is true only for an unpaid session that is waiting for payment with
 * an amount to pay: not for paid, processing, written-off, not-due or unrecognised ones. A server that predates the block (no
 * `payment`) is read the old way: a session awaiting payment with an amount due. Null: nothing to show about payment.
 */
export function resolvePayment(args: { sessionStatus: string; payment?: PaymentInfo; legacyDuePaise?: number }): PaymentView | null {
  const { sessionStatus, payment: p, legacyDuePaise } = args;
  if (!p) {
    return sessionStatus === "awaiting_payment" && validPaise(legacyDuePaise) && legacyDuePaise > 0 ? { kind: "unpaid", amountDuePaise: legacyDuePaise, canPay: true } : null;
  }
  switch (p.status) {
    case "unpaid":
      return {
        kind: "unpaid",
        amountDuePaise: validPaise(p.amountDuePaise) ? p.amountDuePaise : 0,
        revision: p.revision,
        canPay: sessionStatus === "awaiting_payment" && validPaise(p.amountDuePaise) && p.amountDuePaise > 0,
      };
    case "processing":
      return { kind: "processing", amountDuePaise: validPaise(p.amountDuePaise) ? p.amountDuePaise : 0, canPay: false };
    case "paid":
      return { kind: "paid", amountPaidPaise: validPaise(p.amountPaidPaise) ? p.amountPaidPaise : 0, canPay: false };
    case "written_off":
      return { kind: "written_off", ...(validPaise(p.amountWrittenOffPaise) ? { amountWrittenOffPaise: p.amountWrittenOffPaise } : {}), canPay: false };
    case "not_due":
      return { kind: "not_due", canPay: false };
    default:
      return { kind: "unknown", canPay: false };
  }
}

/** The amount the driver is shown and confirms when paying: the same figure the button states. */
export const displayedDue = (v: PaymentView | null): number | undefined => (v && (v.kind === "unpaid" || v.kind === "processing") ? v.amountDuePaise : undefined);

export const SOURCE_LABEL = {
  station_reported_estimate: "Reported by the station; entered by the owner",
  booking_request_estimate: "From your booking request",
} as const;
export const DELIVERED_LABEL = "Entered by the owner";
export const NO_LIVE_DATA = "EV Spot has no live charger data. These figures were entered by the station or given when booking, not read from the charger.";

export interface ChargingView {
  state: "not_started" | "charging" | "finished" | "unavailable";
  headline: string;
  startedAt?: string;
  finishedAt?: string;
  /** An estimate of the energy needed, fixed: it never follows the charge. Only once charging has started. */
  estimate?: { levels?: string; energy: string; sourceLabel: string; recognised: boolean };
  /** Only once finished: what the owner entered as delivered. Never an estimate. */
  delivered?: { energy: string; sourceLabel: string; recognised: boolean };
}

const kwh = (n: number): string => `${Number(n.toFixed(2))} kWh`;
const pct = (n: number): string => `${Number(n.toFixed(1))}%`;

/** The charging information to show, or null when the session has none to show (cancelled or declined, or not sent). */
export function chargingView(charging?: ChargingInfo): ChargingView | null {
  if (!charging) return null;
  switch (charging.state) {
    case "not_applicable":
      return null;
    case "not_started":
      return { state: "not_started", headline: "Charging has not started" };
    case "charging":
    case "finished": {
      const finished = charging.state === "finished";
      const e = charging.estimate;
      const levels = e
        ? [e.startSocPercent !== undefined ? `Start ${pct(e.startSocPercent)}` : null, e.targetSocPercent !== undefined ? `target ${pct(e.targetSocPercent)}` : null].filter(Boolean).join(", ")
        : "";
      return {
        state: finished ? ("finished" as const) : ("charging" as const),
        headline: finished ? "Charging finished" : "Charging has started",
        ...(charging.startedAt ? { startedAt: charging.startedAt } : {}),
        ...(finished && charging.finishedAt ? { finishedAt: charging.finishedAt } : {}),
        ...(e && typeof e.energyKwh === "number"
          ? {
              estimate: {
                ...(levels ? { levels } : {}),
                energy: kwh(e.energyKwh),
                sourceLabel: SOURCE_LABEL[e.source as keyof typeof SOURCE_LABEL] ?? "Source not recognised",
                recognised: e.source in SOURCE_LABEL,
              },
            }
          : {}),
        ...(finished && charging.delivered && typeof charging.delivered.energyKwh === "number"
          ? {
              delivered: {
                energy: kwh(charging.delivered.energyKwh),
                sourceLabel: charging.delivered.source === "owner_entered" ? DELIVERED_LABEL : "Source not recognised",
                recognised: charging.delivered.source === "owner_entered",
              },
            }
          : {}),
      };
    }
    default:
      return { state: "unavailable", headline: "Charging status unavailable" };
  }
}

export { formatRupees };
