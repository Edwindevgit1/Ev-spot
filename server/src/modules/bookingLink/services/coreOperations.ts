/*
 * What the booking service (booking-service/) may ask of this server: the platform commission, a driver's car, and which
 * stations can be booked. A fixed list, nothing else. Its wallet calls go to the wallet service; only the two below, which
 * concern what is held here, are answered by this server.
 */
import mongoose from "mongoose";
import { Booking } from "../../booking/models/booking.model.js";
import type { CarRepository } from "../../car/repositories/car.repository.js";
import type { StationRepository } from "../../station/repositories/station.repository.js";
import type { CommissionService } from "../../subscription/services/commission.service.js";
import type { WalletClient } from "../../walletLink/wallet.client.js";
import type { IWalletHolds } from "../../walletLink/wallet.types.js";

export interface CoreDependencies {
  wallet: Pick<WalletClient, "dueHolds">;
  commission: CommissionService;
  cars: CarRepository;
  stations: StationRepository;
  ownerSubscribed: (ownerId: string) => Promise<boolean>;
}

export type CoreOperation = (...args: any[]) => Promise<unknown>;

/**
 * A fee held for a booking that was made before the booking service existed, and has not been brought over to it, must not
 * be handed to it as abandoned: it would find no booking and give the money back. Such a booking is one here that the
 * booking service never sent (it has no mirrorVersion).
 */
async function withoutOlderBookings(wallets: IWalletHolds[]): Promise<IWalletHolds[]> {
  const holds = wallets.flatMap((w) => w.requestHolds ?? []);
  if (holds.length === 0) return wallets;
  const ids = holds.flatMap((h) => (h.bookingId ? [h.bookingId] : []));
  const older = await Booking.collection
    .find({ mirrorVersion: { $exists: false }, $or: [{ _id: { $in: ids } }, { clientRequestId: { $in: holds.map((h) => h.key) } }] }, { projection: { userId: 1, clientRequestId: 1 } })
    .toArray();
  const byId = new Set(older.map((b) => String(b._id)));
  const byKey = new Set(older.filter((b) => b.clientRequestId).map((b) => `${String(b.userId)} ${String(b.clientRequestId)}`));
  return wallets
    .map((w) => ({ userId: w.userId, requestHolds: (w.requestHolds ?? []).filter((h) => !byId.has(String(h.bookingId)) && !byKey.has(`${String(w.userId)} ${h.key}`)) }))
    .filter((w) => w.requestHolds.length > 0);
}

export function coreOperations({ wallet, commission, cars, stations, ownerSubscribed }: CoreDependencies): ReadonlyMap<string, CoreOperation> {
  return new Map<string, CoreOperation>([
    // The wallet is the wallet service's. This one stays here, because which holds are older than the booking service is known here.
    ["wallet.dueHolds", async (cutoff: Date, now: Date) => await withoutOlderBookings(await wallet.dueHolds(cutoff, now))],
    // Asked by the wallet service before it serves anything: balances still here have to be brought over first.
    ["wallet.legacyCount", async () => await mongoose.connection.db!.collection("wallets").countDocuments()],
    ["commission.split", (session, grossPaise) => commission.split(session, grossPaise)],
    ["commission.decideFor", (session, grossPaise) => commission.decideFor(session, grossPaise)],
    ["commission.findFor", (sessionId) => commission.findFor(sessionId)],
    ["commission.markCredited", (recordId, walletTransactionId) => commission.markCredited(recordId, walletTransactionId)],
    ["cars.findOwned", (userId, carId) => cars.findOwned(userId, carId)],
    ["stations.findApprovedById", (stationId) => stations.findApprovedById(stationId)],
    ["stations.findApprovedByIds", (ids) => stations.findApprovedByIds(ids)],
    ["stations.findByOwner", (ownerId) => stations.findByOwner(ownerId)],
    ["subscriptions.ownerHasLiveSubscription", (ownerId) => ownerSubscribed(ownerId)],
  ]);
}

/** Documents (also nested in an answer) as plain objects, with their ids and times kept as they are. */
export function plain(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(plain);
  if (value instanceof mongoose.Document) return plain(value.toObject());
  if (value && typeof value === "object" && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  }
  return value;
}
