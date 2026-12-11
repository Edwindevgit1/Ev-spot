import type { ChatMessage } from "../hooks/agentReducer";
import type { BookingAction } from "../types";

export type Row = { kind: "message"; message: ChatMessage } | { kind: "action"; action: BookingAction };

/** Messages in their order, with each booking request placed by its time among them (after the messages sent before it). */
export function interleave(messages: readonly ChatMessage[], actions: readonly BookingAction[]): Row[] {
  const queue = [...actions].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const rows: Row[] = [];
  for (const m of messages) {
    while (queue.length && Date.parse(queue[0]!.createdAt) < Date.parse(m.createdAt)) rows.push({ kind: "action", action: queue.shift()! });
    rows.push({ kind: "message", message: m });
  }
  for (const a of queue) rows.push({ kind: "action", action: a });
  return rows;
}
