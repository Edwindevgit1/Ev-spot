import { CalendarClock, Lock } from "lucide-react";
import { useState } from "react";
import { useFlash } from "../../../../lib/useFlash";
import { cn } from "../../../../lib/utils";
import type { BookingProposalInput, SlotsCard } from "../../types";
import { BookingDraftForm } from "./BookingDraftForm";
import { CardShell, Note, type Staleness } from "./CardShell";
import { formatPowerKw, formatSlotDay, formatSlotTime, slotZone } from "./format";

/** Why the server left some of the day's slots out. A reason this card does not know is not shown. */
const EXCLUDED: Record<string, string> = { booked: "already booked", past: "already past", beyondWindow: "too far ahead to book", driverBusy: "overlap your other bookings" };

/**
 * How a slots card asks for a booking request. Absent where requests can't be made (the card only lists slots then).
 * `propose` resolves to an error message to show, or null once the request was made (its card then appears in the chat).
 */
export interface SlotBooking {
  /** Whether the map has a car selected: a request needs one. */
  carSelected: boolean;
  propose: (input: BookingProposalInput) => Promise<string | null>;
}

/**
 * Free one-hour slots, as the server listed them, written in the card's own time zone. While the card is current and
 * requests can be made, each slot is a button that opens the battery form; nothing is booked from here.
 */
export function BookingSlotsCard({ card, staleness = "current", shownAt, booking }: { card: SlotsCard; staleness?: Staleness; shownAt?: string; booking?: SlotBooking }) {
  const zone = slotZone(card.timeZone);
  const [picked, setPicked] = useState<{ chargerIndex: number; startsAt: string } | null>(null);
  /** The charger whose booked slot was just tapped. */
  const [lockedOn, showLocked] = useFlash<number>();
  // Only the current card offers slots to request: an older or superseded list may no longer hold.
  const pickable = staleness === "current" && !!booking;
  const label = (s: { startsAt: string; endsAt: string }) => `${formatSlotTime(s.startsAt, card.timeZone)} – ${formatSlotTime(s.endsAt, card.timeZone)}`;

  return (
    <CardShell
      icon={CalendarClock}
      title={card.stationName ? `Free slots at ${card.stationName}` : "Free slots"}
      subtitle={`${formatSlotDay(card.date)} · times in ${zone} time${card.timeFilter ? ` · ${card.timeFilter} only` : ""}`}
      staleness={staleness}
      staleDetail="Slots may have been taken since."
    >
      {card.chargers.length === 0 && <p className="text-xs text-ink-secondary">No chargers to list.</p>}
      {card.chargers.map((c) => {
        const left = Object.entries(c.excluded)
          .filter(([reason, n]) => n > 0 && reason in EXCLUDED)
          .map(([reason, n]) => `${n} ${EXCLUDED[reason]}`);
        const chosen = pickable && picked?.chargerIndex === c.chargerIndex ? c.slots.find((s) => s.startsAt === picked.startsAt) : undefined;
        const booked = c.bookedSlots ?? [];
        const listed = [...c.slots.map((s) => ({ ...s, taken: false })), ...booked.map((s) => ({ ...s, taken: true }))].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
        return (
          <div key={c.chargerId} className="grid gap-1">
            <p className="flex flex-wrap items-baseline gap-x-2 break-words text-xs font-semibold">
              <span className="min-w-0 break-all">{c.chargerId}</span>
              <span className="font-normal text-ink-secondary">{[c.connectorType, c.powerKw !== undefined ? formatPowerKw(c.powerKw) : null, c.current].filter(Boolean).join(" · ")}</span>
            </p>
            {listed.length === 0 ? (
              <p className="text-xs text-ink-secondary">No free slots listed{card.timeFilter ? " in that time" : ""}.</p>
            ) : (
              <ul aria-label={`Free slots for ${c.chargerId}`} className="flex flex-wrap gap-1.5">
                {listed.map((s) => {
                  const text = (
                    <>
                      <time dateTime={s.startsAt}>{formatSlotTime(s.startsAt, card.timeZone)}</time>
                      {" – "}
                      <time dateTime={s.endsAt}>{formatSlotTime(s.endsAt, card.timeZone)}</time>
                    </>
                  );
                  if (s.taken) {
                    return (
                      <li key={s.startsAt}>
                        <button
                          type="button"
                          aria-label={`${label(s)} on ${c.chargerId}, booked`}
                          onClick={() => showLocked(c.chargerIndex)}
                          className="focus-ring inline-flex items-center gap-1 rounded-full border border-dashed border-line px-2.5 py-1 text-xs font-medium tabular-nums text-ink-muted"
                        >
                          <Lock className="size-3" aria-hidden />
                          {text}
                        </button>
                      </li>
                    );
                  }
                  const selected = chosen?.startsAt === s.startsAt;
                  return (
                    <li key={s.startsAt}>
                      {pickable ? (
                        <button
                          type="button"
                          aria-pressed={selected}
                          aria-label={`Request ${label(s)} on ${c.chargerId}`}
                          onClick={() => setPicked(selected ? null : { chargerIndex: c.chargerIndex, startsAt: s.startsAt })}
                          className={cn(
                            "focus-ring rounded-full border px-2.5 py-1 text-xs font-medium tabular-nums",
                            selected ? "border-primary bg-primary text-on-primary" : "border-line bg-bg hover:bg-surface-hover",
                          )}
                        >
                          {text}
                        </button>
                      ) : (
                        <span className="inline-block rounded-full border border-line bg-bg px-2.5 py-1 text-xs font-medium tabular-nums">{text}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {lockedOn === c.chargerIndex && (
              <p role="status" className="text-xs font-semibold text-offline">
                This slot is already booked by another user.
              </p>
            )}
            {chosen && booking && (
              <BookingDraftForm
                key={`${c.chargerIndex}:${chosen.startsAt}`}
                slotLabel={`${label(chosen)} on ${c.chargerId}`}
                blockedReason={booking.carSelected ? null : "Select the car you are charging on the map first."}
                onCancel={() => setPicked(null)}
                onSubmit={async ({ socCurrent, socTarget }) => {
                  const error = await booking.propose({ stationId: card.stationId, chargerIndex: c.chargerIndex, startsAt: chosen.startsAt, slotDate: card.date, socCurrent, socTarget });
                  if (!error) setPicked(null);
                  return error;
                }}
              />
            )}
            {left.length > 0 && <p className="text-[0.6875rem] text-ink-muted">Left out: {left.join(", ")}.</p>}
          </div>
        );
      })}
      <Note>
        {pickable
          ? "Pick a slot to prepare a booking request. Slots can be taken at any moment, and booking checks again before anything is charged."
          : "Slots can be taken at any moment. Booking checks again before anything is charged, and a list is not a booking."}
      </Note>
      {shownAt && (
        <p className="text-[0.6875rem] text-ink-muted">
          Listed <time dateTime={shownAt}>{new Date(shownAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" })} IST</time>
        </p>
      )}
    </CardShell>
  );
}
