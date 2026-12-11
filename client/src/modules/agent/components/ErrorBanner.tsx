import { TriangleAlert, X } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../../../lib/utils";
import type { AgentError } from "../hooks/agentErrors";
import { errorText } from "./errorText";

interface Props {
  error: AgentError;
  /** Actions for this error: retry, reload, discard. */
  children?: ReactNode;
  onDismiss?: () => void;
  className?: string;
}

/** An inline error with its actions. Announced to screen readers when it appears. */
export function ErrorBanner({ error, children, onDismiss, className }: Props) {
  return (
    <div role="alert" className={cn("grid gap-1.5 rounded-xl border border-offline/40 bg-offline-bg px-3 py-2 text-xs text-offline", className)}>
      <div className="flex items-start gap-2">
        <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
        <p className="min-w-0 flex-1 break-words font-medium">{errorText(error)}</p>
        {onDismiss && (
          <button type="button" onClick={onDismiss} aria-label="Dismiss" className="focus-ring -mr-1 -mt-0.5 grid size-6 shrink-0 place-items-center rounded-full hover:bg-offline/10">
            <X className="size-3.5" aria-hidden />
          </button>
        )}
      </div>
      {children && <div className="flex flex-wrap items-center gap-1 pl-5">{children}</div>}
    </div>
  );
}

/** A small text action for use inside an ErrorBanner. */
export function BannerAction({ children, onClick, disabled }: { children: ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="focus-ring rounded-md px-2 py-1 text-xs font-semibold underline-offset-2 hover:bg-offline/10 hover:underline disabled:opacity-50 disabled:hover:bg-transparent disabled:hover:no-underline"
    >
      {children}
    </button>
  );
}
