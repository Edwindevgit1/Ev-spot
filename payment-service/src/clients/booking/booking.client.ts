export interface CountAndPaise {
  count: number;
  paise: number;
}

/** The figures of bookings and walk-ins for the admin dashboard. */
export interface SessionsOverview {
  totalBookings: number;
  activeSessions: number;
  completedSessions: number;
  refundedPaise: number;
  /** Bookings per Asia/Kolkata day. */
  daily: { day: string; count: number }[];
  pendingDriverEnergy: CountAndPaise;
  pendingOwnerPayouts: CountAndPaise;
  pendingDriverRefunds: CountAndPaise;
  recent: { _id: unknown; userId: unknown; stationName: string; carLabel: string; status: string; amountPaise: number; createdAt: Date }[];
}

/** What this service asks of the booking service. Throws UPSTREAM_UNAVAILABLE when it does not answer. */
export abstract class BookingClient {
  abstract overview(since: Date, recentLimit: number): Promise<SessionsOverview>;
}
