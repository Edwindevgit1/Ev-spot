import { ArrowLeft, History, LoaderCircle, Plus, RotateCw, Sparkles, X } from "lucide-react";
import { useMemo, useState } from "react";
import { ConfirmDialog } from "../../../components/ui/confirm-dialog";
import { cn } from "../../../lib/utils";
import type { UseAgent } from "../hooks/useAgent";
import type { AgentConversation } from "../types";
import { AGENT_PANEL_ID } from "./AgentLauncher";
import { Composer } from "./Composer";
import { ConversationList } from "./ConversationList";
import { BannerAction, ErrorBanner } from "./ErrorBanner";
import { AgentActionCard, AgentCards } from "./cards/AgentCards";
import type { SlotBooking } from "./cards/BookingSlotsCard";
import type { WalkInRequest } from "./cards/ReviewWalkInButton";
import type { MapLink } from "./cards/StationRecommendationCard";
import { computeFreshness } from "./cards/freshness";
import { MessageList } from "./MessageList";

const SUGGESTIONS = ["Find chargers for my car", "Find the cheapest charger near me"];

export type AgentMapLink = MapLink;

interface Props {
  /** The conversation state and actions: everything comes from useAgent, nothing is kept here but what is on screen. */
  agent: UseAgent;
  /** Connects station cards to the map beside the chat. Without it the cards only read. */
  mapLink?: AgentMapLink;
  className?: string;
}

/**
 * The chat panel: a side panel on large screens and a bottom sheet below that. It stays mounted once it has been opened (and
 * is only hidden when closed), so a half-written message and the scroll position survive closing it; the conversation itself
 * lives in useAgent and survives either way.
 */
export function AgentPanel({ agent, mapLink, className }: Props) {
  const open = agent.isOpen;
  const [everOpened, setEverOpened] = useState(open);
  if (open && !everOpened) setEverOpened(true);

  const [view, setView] = useState<"chat" | "history">("chat");
  /** The chat's refresh is being read. */
  const [refreshing, setRefreshing] = useState(false);
  const [toDelete, setToDelete] = useState<AgentConversation | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Which cards a later one replaced, and the server's expiry for the latest station list.
  const resultsExpiresAt = agent.conversation?.state.resultsExpiresAt ?? null;
  const freshness = useMemo(() => computeFreshness(agent.messages, resultsExpiresAt), [agent.messages, resultsExpiresAt]);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const { proposeBooking, proposeWalkIn, reviewAgain: reviewAgainRequest, carSelected } = agent;
  // Slots cards prepare a request here; its card then shows in the chat. Nothing is booked until the driver approves it there.
  const slotBooking = useMemo<SlotBooking>(
    () => ({
      carSelected,
      propose: async (input) => {
        const r = await proposeBooking(input);
        return r.ok ? null : r.error.message;
      },
    }),
    [carSelected, proposeBooking],
  );
  // Station cards prepare a walk-in request here; its card then shows in the chat. Nothing is requested until the driver approves it there.
  const walkInRequest = useMemo<WalkInRequest>(
    () => ({
      carSelected,
      propose: async (stationId) => {
        const r = await proposeWalkIn(stationId);
        return r.ok ? null : r.error.message;
      },
    }),
    [carSelected, proposeWalkIn],
  );
  const reviewAgain = async (actionId: string) => {
    setReviewing(actionId);
    const r = await reviewAgainRequest(actionId);
    setReviewing(null);
    if (!r.ok) agent.reportError(r.error);
  };

  if (!everOpened) return null;

  const loadingConversation = agent.messagesStatus === "loading";
  const loadFailed = agent.messagesStatus === "error";
  const closed = agent.conversation?.status === "closed";
  const hasUnsent = agent.messages.some((m) => m.delivery === "failed");
  const hint = loadingConversation
    ? "Loading the conversation…"
    : loadFailed
      ? "Reload the conversation to continue."
      : closed
        ? "This chat is full. Start a new chat to continue."
        : hasUnsent
          ? "Retry or discard the unsent message to continue."
          : null;

  const newChat = () => {
    agent.startNewConversation();
    setView("chat");
  };
  const openChat = (id: string) => {
    setView("chat");
    void agent.openConversation(id);
  };
  const refreshNow = async () => {
    setRefreshing(true);
    try {
      await agent.refreshChat();
    } finally {
      setRefreshing(false);
    }
  };
  const confirmDelete = async () => {
    if (!toDelete) return;
    setDeleting(true);
    await agent.deleteConversation(toDelete.id);
    setDeleting(false);
    setToDelete(null);
  };

  const iconButton = "focus-ring grid size-9 place-items-center rounded-full text-ink-secondary hover:bg-surface-hover hover:text-ink";

  return (
    <>
      <section
        id={AGENT_PANEL_ID}
        aria-label="Charging assistant"
        hidden={!open}
        className={cn(
          // A bottom sheet on phones and tablets (clear of the navigation dock, which is at the left from 768px); a panel down the right edge from 1024px, where the map's controls shift aside.
          "fixed inset-x-0 bottom-0 z-30 md:left-24 h-[82dvh] max-h-[44rem] min-w-0 flex-col overflow-hidden rounded-t-3xl border border-line bg-surface text-ink shadow-[var(--shadow-elevated)]",
          "lg:absolute lg:inset-x-auto lg:bottom-4 lg:right-4 lg:top-[4.5rem] lg:h-auto lg:max-h-none lg:w-[24rem] lg:rounded-3xl",
          open && "flex",
          className,
        )}
      >
        <header className="flex items-center gap-1 border-b border-line px-3 py-2">
          <Sparkles className="ml-1 size-4 shrink-0 text-ink-secondary" aria-hidden />
          <h2 className="min-w-0 flex-1 truncate px-1 text-sm font-semibold">{view === "history" ? "Your chats" : "Charging assistant"}</h2>
          <button
            type="button"
            onClick={() => setView((v) => (v === "chat" ? "history" : "chat"))}
            aria-label={view === "chat" ? "Chat history" : "Back to chat"}
            title={view === "chat" ? "Chat history" : "Back to chat"}
            aria-pressed={view === "history"}
            className={iconButton}
          >
            {view === "chat" ? <History className="size-4" aria-hidden /> : <ArrowLeft className="size-4" aria-hidden />}
          </button>
          {view === "chat" && agent.activeId && (
            <button
              type="button"
              onClick={() => void refreshNow()}
              disabled={refreshing || agent.sending}
              aria-label="Refresh chat"
              title="Refresh chat"
              className={cn(iconButton, "disabled:opacity-50")}
            >
              {refreshing ? <LoaderCircle className="size-4 animate-spin" aria-hidden /> : <RotateCw className="size-4" aria-hidden />}
            </button>
          )}
          <button type="button" onClick={newChat} aria-label="New chat" title="New chat" className={iconButton}>
            <Plus className="size-4" aria-hidden />
          </button>
          <button type="button" onClick={agent.close} aria-label="Close assistant" title="Close" className={iconButton}>
            <X className="size-4" aria-hidden />
          </button>
        </header>

        {agent.error && (
          <ErrorBanner error={agent.error} onDismiss={loadFailed ? undefined : agent.dismissError} className="m-3 mb-0">
            {loadFailed && <BannerAction onClick={() => void agent.reload()}>Reload</BannerAction>}
          </ErrorBanner>
        )}

        {view === "history" && (
          <ConversationList
            conversations={agent.conversations}
            activeId={agent.activeId}
            status={agent.listStatus}
            error={agent.listError}
            onOpen={openChat}
            onNewChat={newChat}
            onDelete={setToDelete}
            onReload={() => void agent.reload()}
          />
        )}

        {/* Kept mounted while the history shows, so a half-written message is not lost. */}
        <div hidden={view !== "chat"} className={cn("min-h-0 flex-1 flex-col", view === "chat" && "flex")}>
          <MessageList
            messages={agent.messages}
            sending={agent.sending}
            visible={open && view === "chat"}
            hasMoreHistory={agent.hasMoreHistory}
            loadingOlder={agent.loadingOlder}
            onLoadOlder={() => void agent.loadOlderMessages()}
            onRetry={(id) => void agent.retryMessage(id)}
            onDiscard={agent.discardMessage}
            onMoveToNewChat={agent.moveMessageToNewConversation}
            renderCards={(cards, message) => <AgentCards cards={cards} message={message} freshness={freshness} mapLink={mapLink} slotBooking={slotBooking} walkInRequest={walkInRequest} />}
            actions={agent.actions}
            renderAction={(a) => (
              <AgentActionCard
                action={a}
                state={{
                  op: agent.actionOps[a.id],
                  error: agent.actionErrors[a.id],
                  reviewing: reviewing === a.id,
                  onApprove: (id) => void agent.approveAction(id),
                  onReject: (id) => void agent.rejectAction(id),
                  onReviewAgain: (id) => void reviewAgain(id),
                }}
              />
            )}
            empty={
              loadingConversation ? (
                <p role="status" className="flex items-center justify-center gap-2 py-10 text-sm text-ink-secondary">
                  <LoaderCircle className="size-4 animate-spin" aria-hidden /> Loading the conversation…
                </p>
              ) : loadFailed ? null : (
                <EmptyState agent={agent} />
              )
            }
          />
          <div className="border-t border-line p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <Composer canSend={agent.canSend} sending={agent.sending} hint={hint} onSend={(text) => void agent.sendMessage(text)} focusWhen={open && view === "chat"} />
          </div>
        </div>
      </section>

      <ConfirmDialog
        open={toDelete !== null}
        title="Delete this chat?"
        description={toDelete ? `"${toDelete.title}" and its messages will be removed for good.` : undefined}
        confirmLabel="Delete"
        busy={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setToDelete(null)}
      />
    </>
  );
}

/** What a new, empty chat shows: what the assistant can and cannot do, and two things to try. */
function EmptyState({ agent }: { agent: UseAgent }) {
  return (
    <div className="grid gap-4 px-1 py-4 text-sm">
      <div className="grid gap-1.5">
        <p className="font-semibold">Find a charger for your car</p>
        <p className="text-ink-secondary">
          I can find stations that fit your car, show what EV Spot records about their chargers, list free booking times and compare stations. I can't book or pay for you: pick a free slot to prepare
          a booking request, and only your Approve on that request sends it.
        </p>
      </div>
      {agent.listError && !agent.activeId && (
        <ErrorBanner error={agent.listError}>
          <BannerAction onClick={() => void agent.reload()}>Reload</BannerAction>
        </ErrorBanner>
      )}
      <ul aria-label="Things to try" className="flex flex-wrap gap-2">
        {SUGGESTIONS.map((s) => (
          <li key={s}>
            <button
              type="button"
              disabled={!agent.canSend}
              onClick={() => void agent.sendMessage(s)}
              className="focus-ring rounded-full border border-line px-3 py-1.5 text-xs font-medium text-ink-secondary hover:bg-surface-hover hover:text-ink disabled:opacity-50"
            >
              {s}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
