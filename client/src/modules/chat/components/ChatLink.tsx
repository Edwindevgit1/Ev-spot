import { MessageCircle } from "lucide-react";
import { Link } from "react-router";
import { buttonVariants } from "../../../components/ui/button-variants";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { cn } from "../../../lib/utils";
import type { ChatSessionKind } from "../types/chat.types";

/** After these, nothing more is sent. Old conversations stay readable from the Messages page. */
const OVER = ["completed", "cancelled", "rejected", "written_off"];

/** Opens the conversation about one booking or walk-in. Shows nothing once it is over. */
export function ChatLink({ kind, sessionId, status, label, className }: { kind: ChatSessionKind; sessionId: string; status: string; label: string; className?: string }) {
  if (OVER.includes(status)) return null;
  return (
    <Link to={`${APP_ROUTES.USER.MESSAGES}?kind=${kind}&session=${sessionId}`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "justify-self-start gap-1.5", className)}>
      <MessageCircle className="size-4" aria-hidden />
      {label}
    </Link>
  );
}
