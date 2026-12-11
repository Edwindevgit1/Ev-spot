import { Info } from "lucide-react";
import type { ReactNode } from "react";
import type { ChatMessage } from "../../hooks/agentReducer";
import type { AgentCard } from "../../types";
import type { AgentError } from "../../hooks/agentErrors";
import type { ChatAction } from "../../types";
import { BookingProposalCard, type BookingProposalHandlers } from "./BookingProposalCard";
import { BookingSlotsCard, type SlotBooking } from "./BookingSlotsCard";
import type { WalkInRequest } from "./ReviewWalkInButton";
import { WalkInProposalCard, type WalkInProposalHandlers } from "./WalkInProposalCard";
import type { Staleness } from "./CardShell";
import { ChargerAvailabilityCard } from "./ChargerAvailabilityCard";
import { cardKey, useExpired, type CardFreshness } from "./freshness";
import { LocationRequiredCard } from "./LocationRequiredCard";
import { StationComparisonCard } from "./StationComparisonCard";
import { StationRecommendationCard, type MapLink } from "./StationRecommendationCard";
import { VehicleCard } from "./VehicleCard";
import { VehicleRequiredCard } from "./VehicleRequiredCard";

interface Props {
  cards: AgentCard[];
  message: ChatMessage;
  /** From computeFreshness over the loaded messages. A card with no entry is treated as current. */
  freshness: ReadonlyMap<string, CardFreshness>;
  /** How station cards reach the map. Absent when there is no map beside the chat. */
  mapLink?: MapLink;
  /** How a slots card asks for a booking request. Absent: slots are only listed. */
  slotBooking?: SlotBooking;
  /** How station and charger-record cards ask for a walk-in request. Absent: they only read. */
  walkInRequest?: WalkInRequest;
}

/** Picks the card's component. A type this build does not know draws nothing (the schema boundary already drops those). */
function CardView({
  card,
  staleness,
  message,
  mapLink,
  slotBooking,
  walkInRequest,
}: {
  card: AgentCard;
  staleness: Staleness;
  message: ChatMessage;
  mapLink?: MapLink;
  slotBooking?: SlotBooking;
  walkInRequest?: WalkInRequest;
}): ReactNode {
  switch (card.type) {
    case "stations":
      return <StationRecommendationCard card={card} staleness={staleness} mapLink={mapLink} walkIn={walkInRequest} />;
    case "availability":
      return <ChargerAvailabilityCard card={card} staleness={staleness} walkIn={walkInRequest} />;
    case "slots":
      return <BookingSlotsCard card={card} staleness={staleness} shownAt={message.createdAt} booking={slotBooking} />;
    case "comparison":
      return <StationComparisonCard card={card} staleness={staleness} />;
    case "vehicle":
      return <VehicleCard card={card} staleness={staleness} />;
    case "vehicle_required":
      return <VehicleRequiredCard card={card} staleness={staleness} />;
    case "location_required":
      return <LocationRequiredCard card={card} staleness={staleness} />;
    default:
      return null;
  }
}

/** One card with its freshness worked out: superseded wins over expired; the server's expiry decides expired. */
function FreshCard({
  card,
  freshness,
  message,
  mapLink,
  slotBooking,
  walkInRequest,
}: {
  card: AgentCard;
  freshness: CardFreshness | undefined;
  message: ChatMessage;
  mapLink?: MapLink;
  slotBooking?: SlotBooking;
  walkInRequest?: WalkInRequest;
}) {
  const expired = useExpired(freshness?.expiresAt ?? null);
  const staleness: Staleness = freshness?.superseded ? "superseded" : expired ? "expired" : "current";
  return <CardView card={card} staleness={staleness} message={message} mapLink={mapLink} slotBooking={slotBooking} walkInRequest={walkInRequest} />;
}

/** The cards of one assistant message, below its text. Holds no conversation state and makes no requests. */
export function AgentCards({ cards, message, freshness, mapLink, slotBooking, walkInRequest }: Props) {
  return (
    <div className="flex w-full min-w-0 flex-col gap-2">
      {cards.map((card, i) => {
        const f = freshness.get(cardKey(message.id, i));
        // Keyed by the expiry, so a new expiry starts a fresh check instead of reusing the old one's answer.
        return <FreshCard key={`${i}:${f?.expiresAt ?? "-"}`} card={card} freshness={f} message={message} mapLink={mapLink} slotBooking={slotBooking} walkInRequest={walkInRequest} />;
      })}
      {message.cardIssues.length > 0 && (
        <p className="flex items-start gap-1.5 rounded-lg bg-bg px-2.5 py-1.5 text-xs text-ink-muted">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>Some details of this reply could not be shown as a card. The message above has them.</span>
        </p>
      )}
    </div>
  );
}

/** What a request's card needs from the conversation state: its op, its last refusal, and the handlers (the same for both kinds). */
export interface ActionCardState extends BookingProposalHandlers, WalkInProposalHandlers {
  op?: "approve" | "reject";
  error?: AgentError;
  reviewing: boolean;
}

/**
 * A request's card (booking or walk-in, by its `kind`), shown in the conversation among the messages. Its state is the request's
 * own (from the agent service), never a message's: requests are not message cards, so they are registered here beside them.
 */
export function AgentActionCard({ action, state }: { action: ChatAction; state: ActionCardState }) {
  return action.kind === "walk_in" ? <WalkInProposalCard action={action} {...state} /> : <BookingProposalCard action={action} {...state} />;
}
