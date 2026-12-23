import { ArrowLeft } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { Card } from "../../../components/ui/card";
import { PageHeading } from "../../../components/ui/page-heading";
import { APP_ROUTES } from "../../../constants/appRoutes";
import { cn } from "../../../lib/utils";
import { notifyError, parseApiError } from "../../../utils/apiError";
import { ConversationList } from "../components/ConversationList";
import { MessageThread } from "../components/MessageThread";
import type { Conversation } from "../types/chat.types";
import { getConversations, openConversation } from "../services/chat.service";

/** The signed-in person's conversations, and the one that is open. On a phone, one of the two at a time. */
export default function Messages() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      getConversations().then(
        (d) => {
          setConversations(d.conversations);
          setError(null);
        },
        (e: unknown) => setError(parseApiError(e).message),
      ),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);

  // Arriving from a booking or walk-in (?kind=&session=): open its conversation and show it.
  const kind = params.get("kind");
  const session = params.get("session");
  useEffect(() => {
    if (id || !session || (kind !== "booking" && kind !== "walk_in")) return;
    let cancelled = false;
    openConversation(kind, session).then(
      (c) => !cancelled && navigate(APP_ROUTES.USER.MESSAGE_THREAD.replace(":id", c.id), { replace: true }),
      (e: unknown) => {
        if (cancelled) return;
        notifyError(e);
        navigate(APP_ROUTES.USER.MESSAGES, { replace: true });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [id, kind, session, navigate]);

  return (
    <div className="grid gap-6">
      <PageHeading eyebrow="Account" title="Messages" description="Talk to the station, or to your driver, about a booking or walk-in." />
      <div className="grid gap-4 md:grid-cols-[18rem_minmax(0,1fr)] md:items-start">
        <Card className={cn("!p-2", id && "hidden md:block")}>
          {error && (
            <p role="alert" className="p-2 text-sm text-ink-secondary">
              {error}
            </p>
          )}
          {conversations?.length === 0 && <p className="p-2 text-sm text-ink-secondary">No messages yet. Use the Message button on a booking or walk-in.</p>}
          {conversations && <ConversationList conversations={conversations} activeId={id} />}
        </Card>
        {id ? (
          <Card className="grid gap-3 !p-4">
            <Link to={APP_ROUTES.USER.MESSAGES} className="inline-flex items-center gap-2 text-sm text-ink-secondary hover:text-ink md:hidden">
              <ArrowLeft className="size-4" aria-hidden /> All messages
            </Link>
            <MessageThread key={id} id={id} onChange={load} />
          </Card>
        ) : (
          <p className="hidden p-4 text-sm text-ink-secondary md:block">Choose a conversation.</p>
        )}
      </div>
    </div>
  );
}
