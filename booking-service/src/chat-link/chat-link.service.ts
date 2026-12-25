import { Injectable } from "@nestjs/common";
import { BookingRepository } from "../bookings/infrastructure/persistence/booking.repository";
import { StationClient } from "../clients/station/station.client";
import { CustomerDirectoryService } from "../clients/user/customer-directory.service";
import type { SessionKind } from "../energy-payments/domain/payable-session";
import { WalkInRepository } from "../walk-ins/infrastructure/persistence/walk-in.repository";
import type { ChatSessionDto } from "./dto/chat-link.dto";

/** Statuses after which nothing more happens to a booking or walk-in. An unpaid one is still open. */
const OVER = ["completed", "cancelled", "rejected", "written_off"];

/**
 * What the chat service (chat-service/) needs from this one: who the driver and the station owner of one booking or
 * walk-in are, and whether it is still going on. The messages themselves are the chat service's.
 */
@Injectable()
export class ChatLinkService {
  constructor(
    private readonly bookingRepository: BookingRepository,
    private readonly walkInRepository: WalkInRepository,
    private readonly stationClient: StationClient,
    private readonly customerDirectoryService: CustomerDirectoryService,
  ) {}

  async session(kind: SessionKind, id: string): Promise<ChatSessionDto | null> {
    const found = kind === "booking" ? await this.bookingRepository.findById(id) : await this.walkInRepository.findById(id);
    if (!found) return null;
    // Bookings made before owners were recorded on them: the station says whose it is.
    const ownerId = found.ownerId?.toString() ?? (await this.stationClient.findApprovedById(found.stationId.toString()))?.ownerId.toString();
    if (!ownerId) return null;
    const driverId = found.userId.toString();
    const driver = (await this.customerDirectoryService.customers([driverId])).get(driverId);
    return { kind, id, driverId, ownerId, driverName: driver?.name ?? "Driver", stationName: found.stationName, open: !OVER.includes(found.status) };
  }
}
