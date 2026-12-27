import { API_ROUTES } from "../../../constants/apiRoutes";
import type { ApiEnvelope, Role } from "../../../types/auth.types";
import api from "../../../services/api";
import type { OwnerStation, ReviewStatus } from "../../station/services/station.service";
import type { Booking } from "../../booking/services/booking.service";
import type { WalletTotals, WalletTransaction } from "../../wallet/services/wallet.service";
import type { Subscription } from "../../subscription/services/subscription.service";

export interface StationOwner {
  id: string;
  name: string;
  email: string;
  phone?: string;
  ownerStatus: "pending" | "approved" | "rejected";
  blocked: boolean;
  createdAt: string;
}

/** Any account on EV Spot: a driver, a station owner or an admin. */
export interface AdminUser {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: Role;
  ownerStatus?: "pending" | "approved" | "rejected";
  blocked: boolean;
  emailVerified: boolean;
  /** Present (true) only for a super admin. */
  superAdmin?: boolean;
  createdAt: string;
}

/** Every account, newest first. Admin only. */
export const getUsers = async (): Promise<AdminUser[]> => {
  const response = await api.get<ApiEnvelope<{ users: AdminUser[] }>>(API_ROUTES.ADMIN.USERS);
  return response.data.data!.users;
};

/** One account for the detail page. Admin only. */
export const getUser = async (id: string): Promise<AdminUser> => {
  const response = await api.get<ApiEnvelope<{ user: AdminUser }>>(API_ROUTES.ADMIN.userDetail(id));
  return response.data.data!.user;
};

/** Blocks a driver or station owner: they are signed out and cannot log in. Admin only. They are told by notification. */
export const blockUser = async (id: string): Promise<AdminUser> => {
  const response = await api.patch<ApiEnvelope<{ user: AdminUser }>>(API_ROUTES.ADMIN.blockUser(id));
  return response.data.data!.user;
};

/** Lets a blocked driver or station owner log in again. Admin only. */
export const unblockUser = async (id: string): Promise<AdminUser> => {
  const response = await api.patch<ApiEnvelope<{ user: AdminUser }>>(API_ROUTES.ADMIN.unblockUser(id));
  return response.data.data!.user;
};

/** Turns a driver into an admin. They are told by notification. Super admin only. */
export const makeAdmin = async (id: string): Promise<AdminUser> => {
  const response = await api.patch<ApiEnvelope<{ user: AdminUser }>>(API_ROUTES.ADMIN.makeAdmin(id));
  return response.data.data!.user;
};

/** Turns an admin back into a driver and ends their admin sessions. Super admin only. */
export const removeAdmin = async (id: string): Promise<AdminUser> => {
  const response = await api.patch<ApiEnvelope<{ user: AdminUser }>>(API_ROUTES.ADMIN.removeAdmin(id));
  return response.data.data!.user;
};

/** Blocks an admin: they are signed out and cannot sign in. Super admin only. */
export const blockAdmin = async (id: string): Promise<AdminUser> => {
  const response = await api.patch<ApiEnvelope<{ user: AdminUser }>>(API_ROUTES.ADMIN.blockAdmin(id));
  return response.data.data!.user;
};

/** Lets a blocked admin sign in again. Super admin only. */
export const unblockAdmin = async (id: string): Promise<AdminUser> => {
  const response = await api.patch<ApiEnvelope<{ user: AdminUser }>>(API_ROUTES.ADMIN.unblockAdmin(id));
  return response.data.data!.user;
};

/** One station owner and every station they listed. Admin only. */
export interface StationOwnerDetail {
  owner: StationOwner;
  stations: OwnerStation[];
}

/** One station owner with their stations, for the owner detail page. Admin only. */
export const getStationOwner = async (id: string): Promise<StationOwnerDetail> => {
  const response = await api.get<ApiEnvelope<StationOwnerDetail>>(API_ROUTES.ADMIN.ownerDetail(id));
  return response.data.data!;
};

/** Every station owner, pending ones first. Admin only. */
export const getStationOwners = async (): Promise<StationOwner[]> => {
  const response = await api.get<ApiEnvelope<{ owners: StationOwner[] }>>(API_ROUTES.ADMIN.OWNERS);
  return response.data.data!.owners;
};

/** How a station owner stands with EV Spot: approval, account block, plan, and whether they can operate now. */
export interface OwnerStanding {
  ownerId: string;
  ownerStatus: "pending" | "approved" | "rejected" | null;
  blocked: boolean;
  subscription: Subscription | null;
  access: { receiveBookings: boolean; startSessions: boolean; receivePayouts: boolean; showOnMap: boolean };
}

/** One owner's standing, shown on a station's review page. Admin only. */
export const getOwnerStanding = async (id: string): Promise<OwnerStanding> => {
  const response = await api.get<ApiEnvelope<{ standing: OwnerStanding }>>(API_ROUTES.ADMIN.ownerStanding(id));
  return response.data.data!.standing;
};

/** Blocks an owner: they are signed out and cannot log in until unblocked. They are told by notification. */
export const blockStationOwner = async (id: string): Promise<StationOwner> => {
  const response = await api.patch<ApiEnvelope<{ owner: StationOwner }>>(API_ROUTES.ADMIN.blockOwner(id));
  return response.data.data!.owner;
};

/** Lets a blocked owner log in again. They are told by notification. */
export const unblockStationOwner = async (id: string): Promise<StationOwner> => {
  const response = await api.patch<ApiEnvelope<{ owner: StationOwner }>>(API_ROUTES.ADMIN.unblockOwner(id));
  return response.data.data!.owner;
};

/** Rejects an owner's request. They are told by notification. */
export const rejectStationOwner = async (id: string): Promise<StationOwner> => {
  const response = await api.patch<ApiEnvelope<{ owner: StationOwner }>>(API_ROUTES.ADMIN.rejectOwner(id));
  return response.data.data!.owner;
};

/** Approves an owner. They are told by notification. */
export const approveStationOwner = async (id: string): Promise<StationOwner> => {
  const response = await api.patch<ApiEnvelope<{ owner: StationOwner }>>(API_ROUTES.ADMIN.approveOwner(id));
  return response.data.data!.owner;
};

/** A station awaiting or past review, with the owner who listed it. */
/** One past decision and the note the owner was sent. */
export interface ReviewEntry {
  decision: ReviewStatus;
  note?: string;
  reviewedAt: string;
  /** The decision was about an edit to an approved station. */
  change?: boolean;
}

export interface StationForReview extends OwnerStation {
  owner: { id: string; name: string; email: string; phone?: string; blocked: boolean };
  /** Every decision so far, newest first. */
  reviewHistory: ReviewEntry[];
  blocked: boolean;
}

/** Station profiles for review. Pass a status to filter, or none for all. Admin only. */
export const getStationsForReview = async (status?: ReviewStatus): Promise<StationForReview[]> => {
  const response = await api.get<ApiEnvelope<{ stations: StationForReview[] }>>(API_ROUTES.ADMIN.STATIONS, {
    params: status ? { status } : undefined,
  });
  return response.data.data!.stations;
};

/** One station for the review detail page. Admin only. */
export const getStationForReview = async (id: string): Promise<StationForReview> => {
  const response = await api.get<ApiEnvelope<{ station: StationForReview }>>(API_ROUTES.ADMIN.station(id));
  return response.data.data!.station;
};

/** Hides a station from drivers and shows it as suspended. The owner is told the reason by notification. */
export const blockStation = async (id: string, reason: string): Promise<StationForReview> => {
  const response = await api.patch<ApiEnvelope<{ station: StationForReview }>>(API_ROUTES.ADMIN.blockStation(id), { reason });
  return response.data.data!.station;
};

/** Shows a blocked station to drivers again. The owner is told by notification. */
export const unblockStation = async (id: string): Promise<StationForReview> => {
  const response = await api.patch<ApiEnvelope<{ station: StationForReview }>>(API_ROUTES.ADMIN.unblockStation(id));
  return response.data.data!.station;
};

/** Approves a station profile, or asks for a correction or rejects it with a note. The owner is told by notification. */
export const reviewStation = async (id: string, decision: "approved" | "rejected" | "needs_correction", note?: string): Promise<StationForReview> => {
  const response = await api.patch<ApiEnvelope<{ station: StationForReview }>>(API_ROUTES.ADMIN.reviewStation(id), {
    decision,
    ...(note ? { note } : {}),
  });
  return response.data.data!.station;
};

/** Approves or rejects an owner's edit. `submittedAt` is that of the edit shown, so a newer one is never decided by mistake. */
export const decideStationChange = async (id: string, decision: "approved" | "rejected", submittedAt: string, note?: string): Promise<StationForReview> => {
  const response = await api.patch<ApiEnvelope<{ station: StationForReview }>>(API_ROUTES.ADMIN.stationChanges(id), {
    decision,
    submittedAt,
    ...(note ? { note } : {}),
  });
  return response.data.data!.station;
};

/** A registered car, as the admin sees it. */
export interface AdminUserCar {
  id: string;
  nickname: string;
  registrationNumber?: string;
  batteryKwh?: number;
  connectorType: string;
}

/** One driver's cars. Admin only. */
export const getUserCars = async (id: string): Promise<AdminUserCar[]> => {
  const response = await api.get<ApiEnvelope<{ cars: AdminUserCar[] }>>(API_ROUTES.ADMIN.userCars(id));
  return response.data.data!.cars;
};

/** One driver's bookings, newest first. Admin only. */
export const getUserBookings = async (id: string): Promise<Booking[]> => {
  const response = await api.get<ApiEnvelope<{ bookings: Booking[] }>>(API_ROUTES.ADMIN.userBookings(id));
  return response.data.data!.bookings;
};

/** One driver's wallet: balance, lifetime totals and transactions, newest first. Admin only. */
export interface AdminUserTransactions {
  balancePaise: number;
  totals: WalletTotals;
  transactions: WalletTransaction[];
}

export const getUserTransactions = async (id: string): Promise<AdminUserTransactions> => {
  const response = await api.get<ApiEnvelope<AdminUserTransactions>>(API_ROUTES.ADMIN.userTransactions(id));
  return response.data.data!;
};
