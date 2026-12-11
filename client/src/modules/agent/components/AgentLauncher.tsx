import { MessageCircle, X } from "lucide-react";
import { cn } from "../../../lib/utils";

/** The id of the chat panel, for the launcher's aria-controls. */
export const AGENT_PANEL_ID = "agent-panel";

interface Props {
  open: boolean;
  onToggle: () => void;
  className?: string;
}

/** The round map button that opens and closes the charging assistant. Looks like the map's other round buttons. */
export function AgentLauncher({ open, onToggle, className }: Props) {
  const label = open ? "Close charging assistant" : "Open charging assistant";
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-expanded={open}
      aria-controls={AGENT_PANEL_ID}
      onClick={onToggle}
      className={cn(
        "focus-ring grid size-11 place-items-center rounded-full border border-line shadow-[var(--shadow-elevated)] backdrop-blur transition-colors",
        open ? "bg-primary text-on-primary" : "bg-surface/90 text-ink hover:bg-surface-hover",
        className,
      )}
    >
      {open ? <X className="size-5" aria-hidden /> : <MessageCircle className="size-5" aria-hidden />}
    </button>
  );
}
