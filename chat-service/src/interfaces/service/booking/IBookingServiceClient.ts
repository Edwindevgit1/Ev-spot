import type { SessionKind } from "@/models/conversation.model";

/** One booking or walk-in, as the booking service answers it. */
export interface ChatSession {
  kind: SessionKind;
  id: string;
  driverId: string;
  ownerId: string;
  driverName: string;
  stationName: string;
  /** False once the session is over. */
  open: boolean;
}

export interface IBookingServiceClient {
  /** Null when there is no such booking or walk-in. Throws (503) when the booking service does not answer. */
  session(kind: SessionKind, id: string): Promise<ChatSession | null>;
}
