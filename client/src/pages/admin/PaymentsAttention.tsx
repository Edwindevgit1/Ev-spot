import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { Card } from "../../components/ui/card";
import { ConfirmDialog } from "../../components/ui/confirm-dialog";
import { Textarea } from "../../components/ui/form";
import { PageHeading } from "../../components/ui/page-heading";
import { notify } from "../../lib/notify";
import { istDateTime } from "../../modules/booking/constants/format";
import { getPaymentsNeedingAttention, writeOffPayment } from "../../modules/payment/payment.service";
import type { AttentionItem, AttentionList } from "../../modules/payment/payment.types";
import { formatRupees } from "../../modules/wallet/services/wallet.service";
import { parseApiError } from "../../utils/apiError";
import PaymentLedger from "./PaymentLedger";

export const WRITE_OFF_MIN_REASON = 10;

const BLOCKED_TEXT: Record<string, string> = {
  payment_in_progress: "A payment is being processed. A write-off is not possible until it finishes.",
  prepaid_needs_review: "This booking has energy paid up front, which a write-off cannot settle. It needs a manual review.",
};

/** Energy payments still waiting on a driver, for an admin to review. A write-off closes the energy amount without charging the driver. */
export default function PaymentsAttention() {
  const [list, setList] = useState<AttentionList | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [target, setTarget] = useState<AttentionItem | null>(null);
  const [reason, setReason] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);

  const load = useCallback(() => {
    getPaymentsNeedingAttention()
      .then((l) => {
        setList(l);
        setLoadError(null);
      })
      .catch((e) => setLoadError(parseApiError(e).message));
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const close = () => {
    setTarget(null);
    setReason("");
    setError(null);
  };
  const reasonOk = reason.trim().length >= WRITE_OFF_MIN_REASON;

  const confirm = async () => {
    if (!target || !reasonOk || inFlight.current) return;
    inFlight.current = true;
    setSending(true);
    setError(null);
    try {
      await writeOffPayment(target.kind, target.id, reason.trim());
      notify.success("Payment written off. The driver was not charged.");
      close();
      load();
    } catch (e) {
      const parsed = parseApiError(e);
      setError(parsed.message);
      // A conflict (already processing, paid or written off) means the list is out of date: read it again.
      if (parsed.status === 409) load();
    } finally {
      inFlight.current = false;
      setSending(false);
    }
  };

  return (
    <div className="grid gap-6">
      <div className="flex items-start justify-between gap-3">
        <PageHeading eyebrow="Payments" title="Payments" description="Sessions still waiting on a driver's payment come first, then every payment on the platform." />
        <Button variant="outline" size="sm" onClick={load} aria-label="Refresh payments">
          <RefreshCw className="size-4" aria-hidden /> Refresh
        </Button>
      </div>

      {loadError && (
        <p role="alert" className="text-sm text-ink-secondary">
          {loadError}
        </p>
      )}
      {!list && !loadError && <p className="text-sm text-ink-secondary">Loading…</p>}
      {list && list.items.length === 0 && <p className="text-sm text-ink-secondary">Nothing is waiting for payment.</p>}
      {list?.truncated && <p className="text-sm text-ink-secondary">Only the oldest sessions are listed. Resolve some and refresh to see the rest.</p>}

      <div className="grid gap-3" data-testid="attention-list">
        {list?.items.map((i) => (
          <Card key={`${i.kind}-${i.id}`} className="grid gap-2 !p-4 text-sm" data-testid="attention-item">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold">
                {i.kind === "booking" ? "Booking" : "Walk-in"}
                {i.reference ? ` ${i.reference}` : ""} · {i.stationName}
              </p>
              <span className="rounded-full border border-line px-2.5 py-0.5 text-xs">{i.payment.status === "processing" ? "Payment processing" : "Unpaid"}</span>
            </div>
            <p className="text-ink-secondary">
              Driver {i.driverName} · <span className="font-semibold text-ink">{formatRupees(i.payment.amountDuePaise)}</span> due
              {i.payment.corrections > 0 ? ` · corrected ${i.payment.corrections} time${i.payment.corrections === 1 ? "" : "s"}` : ""}
            </p>
            <p className="text-xs text-ink-muted">
              Waiting since {istDateTime(i.awaitingSince)}
              {i.processingSince ? ` · payment started ${istDateTime(i.processingSince)}` : ""}
            </p>
            {i.canWriteOff ? (
              <div>
                <Button size="sm" variant="outline" onClick={() => setTarget(i)}>
                  Write off
                </Button>
              </div>
            ) : (
              <p className="text-xs text-ink-secondary">{BLOCKED_TEXT[i.writeOffBlockedReason ?? ""] ?? "A write-off is not available for this session."}</p>
            )}
          </Card>
        ))}
      </div>

      <section className="grid gap-3" aria-labelledby="attention-heading">
        <h2 id="attention-heading" className="text-xl font-semibold">
          Needing attention
        </h2>
        <p className="text-sm text-ink-muted">Charging sessions where the energy payment is still waiting on the driver, oldest first.</p>
      </section>

      <PaymentLedger />

      <ConfirmDialog
        open={!!target}
        title="Write off this payment?"
        description={
          target
            ? `This closes the ${formatRupees(target.payment.amountDuePaise)} energy amount for ${target.driverName} without charging them. The station is not paid for the energy. This cannot be undone.`
            : undefined
        }
        confirmLabel="Write off"
        busy={sending}
        confirmDisabled={!reasonOk}
        onConfirm={confirm}
        onCancel={close}
      >
        <div className="grid gap-2">
          <label className="grid gap-1 text-sm">
            Reason (at least {WRITE_OFF_MIN_REASON} characters)
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={300} aria-label="Reason for the write-off" />
          </label>
          {reason.length > 0 && !reasonOk && <p className="text-xs text-ink-secondary">Give a reason of at least {WRITE_OFF_MIN_REASON} characters.</p>}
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
