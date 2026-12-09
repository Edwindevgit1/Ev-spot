import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { Button } from "./button";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Shows a spinner on the confirm button and blocks closing while the action runs. */
  busy?: boolean;
  /** Extra content under the description, such as a form field. */
  children?: ReactNode;
  /** Turns the confirm button off, e.g. until a required field is filled. */
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Modal yes/cancel question. Escape or a click outside cancels; focus starts on the first field, or on Cancel so Enter is never destructive by accident. */
export function ConfirmDialog({ open, title, description, confirmLabel = "Yes", cancelLabel = "Cancel", busy = false, children, confirmDisabled = false, onConfirm, onCancel }: ConfirmDialogProps) {
  const titleId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  // Callers often pass a new onCancel on every render. Keeping the latest one in a ref means the effects below
  // run only when the dialog opens or closes, so typing in a field never moves the focus away from it.
  const latest = useRef({ busy, onCancel });
  latest.current = { busy, onCancel };

  // On open, focus the first field if the dialog has one, otherwise Cancel so Enter is never destructive by accident.
  useEffect(() => {
    if (!open) return;
    const field = dialogRef.current?.querySelector<HTMLElement>("input, textarea, select");
    (field ?? cancelRef.current)?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !latest.current.busy && latest.current.onCancel();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[100] grid place-items-center p-4">
          <motion.div
            className="absolute inset-0 bg-black/50"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => !busy && onCancel()}
            aria-hidden
          />
          <motion.div
            ref={dialogRef}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby={titleId}
            className="relative w-full max-w-sm rounded-3xl border border-line bg-surface p-6 text-ink shadow-[var(--shadow-elevated)]"
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98 }}
            transition={{ duration: 0.15 }}
          >
            <h2 id={titleId} className="text-xl">{title}</h2>
            {description && <p className="mt-2 text-sm text-ink-secondary">{description}</p>}
            {children && <div className="mt-4 grid gap-2">{children}</div>}
            <div className="mt-6 flex justify-end gap-3">
              <Button ref={cancelRef} variant="outline" onClick={onCancel} disabled={busy}>
                {cancelLabel}
              </Button>
              <Button variant="primary" onClick={onConfirm} isLoading={busy} disabled={confirmDisabled || busy}>
                {confirmLabel}
              </Button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
