export const SESSION_KINDS = ["booking", "walk_in"] as const;
export type SessionKind = (typeof SESSION_KINDS)[number];

export class LastMessage {
  messageId: string;
  senderId: string;
  text: string;
  createdAt: Date;
}

/** The one conversation about one booking or walk-in, between its driver and the station's owner. */
export class Conversation {
  id: string;
  kind: SessionKind;
  sessionId: string;
  driverId: string;
  ownerId: string;
  /** Kept from when the conversation was opened, so the list needs no other service. */
  driverName: string;
  stationName: string;
  /** The newest message, for the list. Absent until one is sent. */
  lastMessage?: LastMessage;
  createdAt: Date;
  updatedAt: Date;
}
