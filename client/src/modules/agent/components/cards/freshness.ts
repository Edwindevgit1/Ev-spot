import { useCallback, useSyncExternalStore } from "react";
import type { ChatMessage } from "../../hooks/agentReducer";
import { isExpired } from "../../hooks/agentReducer";
import type { AgentCard } from "../../types";

/**
 * What the driver is told about how current a card is.
 * - superseded: a later card of the same kind replaced it. It stays in the history, marked as an earlier one.
 * - expiresAt: for the latest station list only, the server's own expiry (conversation.state.resultsExpiresAt). The client
 *   has no time limit of its own and adds none for other cards, because the server states none for them.
 */
export interface CardFreshness {
  superseded: boolean;
  expiresAt: string | null;
}

export const cardKey = (messageId: string, index: number): string => `${messageId}:${index}`;

/** The stations a card is about, for deciding whether a later card replaces it. */
function subject(card: AgentCard): string | null {
  switch (card.type) {
    case "availability":
      return card.stations
        .map((s) => s.stationId)
        .sort()
        .join(",");
    case "slots":
      return `${card.stationId}@${card.date}`;
    case "comparison":
      return card.stations
        .map((s) => s.stationId)
        .sort()
        .join(",");
    case "stations":
      return "list"; // any new list replaces the earlier one
    default:
      return null;
  }
}

/** Overlap rule: same-kind cards replace an earlier one when they are about the same station(s), or any list for station lists. */
function replaces(later: AgentCard, earlier: AgentCard): boolean {
  if (later.type !== earlier.type) return false;
  const a = subject(later);
  const b = subject(earlier);
  if (a === null || b === null) return false;
  if (later.type === "stations" || later.type === "slots") return a === b;
  const set = new Set(b.split(","));
  return a.split(",").some((id) => set.has(id)); // availability and comparison: any station in common
}

/**
 * Works out, for every card in the loaded messages, whether a later card replaced it. Pure: the time is not involved here.
 * `resultsExpiresAt` is the server's expiry for the conversation's latest station list; it is attached to the latest
 * station card only (null when the server has none, which means no expiry is claimed).
 */
export function computeFreshness(messages: readonly ChatMessage[], resultsExpiresAt: string | null): Map<string, CardFreshness> {
  const flat: { key: string; card: AgentCard }[] = [];
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    m.cards.forEach((card, i) => flat.push({ key: cardKey(m.id, i), card }));
  }
  const out = new Map<string, CardFreshness>();
  let latestStations = -1;
  flat.forEach((entry, i) => {
    if (entry.card.type === "stations") latestStations = i;
  });
  flat.forEach((entry, i) => {
    const superseded = flat.slice(i + 1).some((later) => replaces(later.card, entry.card));
    out.set(entry.key, { superseded, expiresAt: i === latestStations ? resultsExpiresAt : null });
  });
  return out;
}

/**
 * True from the moment the server's expiry passes. It reads the clock when asked and a timer wakes it at that moment, so a
 * different expiry (a new result list) is judged on its own, never on the answer for the old one.
 */
export function useExpired(expiresAt: string | null): boolean {
  const subscribe = useCallback(
    (notify: () => void) => {
      if (expiresAt === null) return () => {};
      const wait = Date.parse(expiresAt) - Date.now();
      if (!(wait > 0)) return () => {};
      const id = setTimeout(notify, Math.min(wait, 2 ** 31 - 1));
      return () => clearTimeout(id);
    },
    [expiresAt],
  );
  return useSyncExternalStore(subscribe, () => isExpired(expiresAt, Date.now()));
}

/**
 * Whole seconds left until the server's deadline, counting down once a second; 0 once it has passed. For a booking request's
 * approval deadline (its `expiresAt`): the client has no limit of its own.
 */
export function useSecondsLeft(expiresAt: string): number {
  const left = useCallback(() => Math.max(0, Math.ceil((Date.parse(expiresAt) - Date.now()) / 1000)), [expiresAt]);
  const subscribe = useCallback(
    (notify: () => void) => {
      if (left() === 0) return () => {};
      const id = setInterval(notify, 1000);
      return () => clearInterval(id);
    },
    [left],
  );
  return useSyncExternalStore(subscribe, left);
}
