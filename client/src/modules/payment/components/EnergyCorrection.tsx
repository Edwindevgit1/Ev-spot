import { useState } from "react";
import { Button } from "../../../components/ui/button";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { Input, Textarea } from "../../../components/ui/form";
import { notify } from "../../../lib/notify";
import { parseApiError } from "../../../utils/apiError";
import { istDateTime } from "../../booking/constants/format";
import { formatRupees } from "../../wallet/services/wallet.service";
import type { CorrectionPreview, EnergyCorrectionInfo } from "../payment.types";

export const CORRECTION_MIN_REASON = 3;

const BLOCKED_TEXT: Record<string, string> = {
  not_awaiting_payment: "The energy can only be corrected while the driver still has to pay.",
  payment_in_progress: "The driver's payment is being processed, so the energy cannot be changed now.",
  limit_reached: "The energy has already been corrected the most times allowed.",
};

export interface EnergyCorrectionProps {
  info?: EnergyCorrectionInfo;
  /** The server prices the proposed energy. Nothing is written. */
  preview: (kwh: number) => Promise<CorrectionPreview>;
  /** Sends the correction. Resolves once the server has applied it and the caller has the refreshed session. */
  submit: (kwh: number, reason: string) => Promise<void>;
  /** The server refused with a conflict, so the session on screen is out of date: read it again. */
  onStale?: () => void;
}

const who = (by: string) => (by === "owner" ? "You" : by === "support" ? "EV Spot support" : "Someone");

/** The owner's energy correction for a session still waiting for payment. The action exists only where the server says it is allowed; every amount shown comes from the server. */
export function EnergyCorrection({ info, preview, submit, onStale }: EnergyCorrectionProps) {
  const [open, setOpen] = useState(false);
  const [kwhText, setKwhText] = useState("");
  const [reason, setReason] = useState("");
  const [priced, setPriced] = useState<(CorrectionPreview & { asked: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pricing, setPricing] = useState(false);
  const [sending, setSending] = useState(false);
  if (!info) return null;

  const kwh = Number(kwhText);
  const kwhOk = kwhText.trim() !== "" && Number.isFinite(kwh) && kwh > 0;
  const reasonOk = reason.trim().length >= CORRECTION_MIN_REASON;
  // The new amount is shown for the energy typed; changing the energy afterwards hides it until it is priced again.
  const current = priced && priced.asked === kwhText.trim() ? priced : null;

  const close = () => {
    setOpen(false);
    setKwhText("");
    setReason("");
    setPriced(null);
    setError(null);
  };
  const price = async () => {
    if (!kwhOk || pricing) return;
    setPricing(true);
    setError(null);
    try {
      setPriced({ ...(await preview(kwh)), asked: kwhText.trim() });
    } catch (e) {
      setPriced(null);
      const parsed = parseApiError(e);
      setError(parsed.message);
      if (parsed.status === 409) onStale?.();
    } finally {
      setPricing(false);
    }
  };
  const send = async () => {
    if (!current || !reasonOk || sending) return;
    setSending(true);
    setError(null);
    try {
      await submit(kwh, reason.trim());
      notify.success("Energy corrected. The driver has been told the new amount.");
      close();
    } catch (e) {
      const parsed = parseApiError(e);
      setError(parsed.message);
      if (parsed.status === 409) onStale?.();
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="grid gap-2 border-t border-line pt-3 text-sm" data-testid="energy-correction">
      <p className="font-semibold">Energy correction</p>
      <p className="text-ink-secondary">
        Corrected {info.used} of {info.max} times.
        {info.currentKwh !== undefined && info.currentPaise !== undefined ? ` Now ${info.currentKwh} kWh, ${formatRupees(info.currentPaise)} due.` : ""}
      </p>
      {info.canCorrect ? (
        <div>
          <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
            Correct energy
          </Button>
        </div>
      ) : (
        <p className="text-ink-secondary" data-testid="correction-blocked">
          {BLOCKED_TEXT[info.blockedReason ?? ""] ?? "The energy cannot be corrected now."}
        </p>
      )}
      {info.history.length > 0 && (
        <ul className="grid gap-1.5" aria-label="Correction history">
          {info.history.map((h, i) => (
            <li key={`${h.at}-${i}`} className="rounded-lg border border-line p-2 text-xs">
              <span className="font-semibold">{who(h.by)}</span> {h.action === "written_off" ? "closed this payment without charging the driver" : "corrected the energy"} · {istDateTime(h.at)}
              <br />
              {h.kwhBefore !== undefined && h.kwhAfter !== undefined ? `${h.kwhBefore} → ${h.kwhAfter} kWh · ` : ""}
              {formatRupees(h.paiseBefore)} → {formatRupees(h.paiseAfter)}
              {h.reason ? <span className="block text-ink-secondary">Reason: {h.reason}</span> : null}
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={open}
        title="Correct the energy delivered"
        description="Enter the energy the driver actually received. The server works out the new amount, and the driver is told before they pay."
        confirmLabel="Correct energy"
        busy={sending}
        confirmDisabled={!current || !reasonOk}
        onConfirm={send}
        onCancel={close}
      >
        <div className="grid gap-3">
          <label className="grid gap-1 text-sm">
            Energy delivered (kWh)
            <Input inputMode="decimal" value={kwhText} onChange={(e) => setKwhText(e.target.value)} aria-label="Energy delivered in kWh" />
          </label>
          <div>
            <Button size="sm" variant="outline" onClick={price} isLoading={pricing} disabled={!kwhOk}>
              Show new amount
            </Button>
          </div>
          {current && (
            <p role="status" data-testid="correction-preview">
              Now {current.currentKwh} kWh = <span className="font-semibold">{formatRupees(current.currentPaise)}</span>. After the correction: {current.proposedKwh} kWh ={" "}
              <span className="font-semibold">{formatRupees(current.proposedPaise)}</span>.
            </p>
          )}
          <label className="grid gap-1 text-sm">
            Reason (at least {CORRECTION_MIN_REASON} characters)
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Reason for the correction" rows={2} />
          </label>
          {reason.length > 0 && !reasonOk && <p className="text-xs text-ink-secondary">Give a reason of at least {CORRECTION_MIN_REASON} characters.</p>}
          {error && (
            <p role="alert" className="text-sm text-ink-secondary">
              {error}
            </p>
          )}
        </div>
      </ConfirmDialog>
    </div>
  );
}
