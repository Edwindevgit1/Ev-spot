/*
 * What the chat service (chat-service/) needs from this one: who the driver and the station owner of one booking or
 * walk-in are, and whether it is still going on. The messages themselves are the chat service's.
 */
import type { ICustomerDirectory, IStationSource } from "@/interfaces/core/sources";
import type { BookingRepository } from "@/modules/booking/repositories/booking.repository";
import type { WalkInRepository } from "@/modules/walkin/repositories/walkIn.repository";

export type ChatSessionKind = "booking" | "walk_in";

export interface ChatSession {
  kind: ChatSessionKind;
  id: string;
  driverId: string;
  ownerId: string;
  driverName: string;
  stationName: string;
  /** False once the session is over: its messages can still be read, but no more are sent. */
  open: boolean;
}

/** Statuses after which nothing more happens to a booking or walk-in. An unpaid one is still open. */
const OVER = ["completed", "cancelled", "rejected", "written_off"];

export class ChatLinkService {
  constructor(
    private _bookings: BookingRepository,
    private _walkIns: WalkInRepository,
    private _stations: IStationSource,
    private _customers: ICustomerDirectory,
  ) {}

  async session(kind: ChatSessionKind, id: string): Promise<ChatSession | null> {
    const found = kind === "booking" ? await this._bookings.findById(id) : await this._walkIns.findById(id);
    if (!found) return null;
    // Bookings made before owners were recorded on them: the station says whose it is.
    const ownerId = found.ownerId?.toString() ?? (await this._stations.findApprovedById(found.stationId.toString()))?.ownerId.toString();
    if (!ownerId) return null;
    const driverId = found.userId.toString();
    const driver = (await this._customers.customers([driverId])).get(driverId);
    return { kind, id, driverId, ownerId, driverName: driver?.name ?? "Driver", stationName: found.stationName, open: !OVER.includes(found.status) };
  }
}
