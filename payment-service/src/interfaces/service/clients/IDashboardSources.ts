/** What the admin dashboard asks of the services that own the figures. */
export interface ICountAndPaise {
  count: number;
  paise: number;
}

export interface IDashboardAccounts {
  drivers: number;
  owners: number;
  newDrivers: number;
  /** The newest drivers and owners. */
  recent: { id: string; name: string; role: string; createdAt: string }[];
}

export interface IDashboardStations {
  approved: number;
  /** Waiting for review, the longest-waiting first. */
  pending: { _id: unknown; name: string; code: string; ownerId: unknown; createdAt: Date }[];
  /** The latest reviews. */
  reviewed: { name: string; code: string; ownerId: unknown; reviewStatus: string; reviewedAt: Date }[];
}

export interface IDashboardSessions {
  totalBookings: number;
  activeSessions: number;
  completedSessions: number;
  refundedPaise: number;
  /** Bookings per Asia/Kolkata day. */
  daily: { day: string; count: number }[];
  pendingDriverEnergy: ICountAndPaise;
  pendingOwnerPayouts: ICountAndPaise;
  pendingDriverRefunds: ICountAndPaise;
  recent: { _id: unknown; userId: unknown; stationName: string; carLabel: string; status: string; amountPaise: number; createdAt: Date }[];
}

export interface IDashboardSources {
  accounts(newSince: Date): Promise<IDashboardAccounts>;
  stations(recentLimit: number): Promise<IDashboardStations>;
  sessions(since: Date, recentLimit: number): Promise<IDashboardSessions>;
  /** Names of the accounts with these ids. Unknown ids are left out. */
  names(userIds: string[]): Promise<Map<string, string>>;
}
