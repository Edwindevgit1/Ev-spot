/*
 * What the booking service (booking-service/) may ask of this server: a driver's car, and which stations can be booked.
 * The wallet, payment and subscription services ask what is still here from before them. A fixed list, nothing else.
 */
import mongoose from "mongoose";
import { Booking } from "../../booking/models/booking.model.js";
import type { CarRepository } from "../../car/repositories/car.repository.js";
import type { StationRepository } from "../../station/repositories/station.repository.js";
import type { WalletClient } from "../../walletLink/wallet.client.js";
import type { IWalletHolds } from "../../walletLink/wallet.types.js";

export interface CoreDependencies {
  wallet: Pick<WalletClient, "dueHolds">;
  cars: CarRepository;
  stations: StationRepository;
}

/** What the payment service and the subscription service bring over: see their importFromServer and importPlans. */
const PAYMENT_COLLECTIONS = ["subscription_payments", "revenue_entries", "commission_transactions", "gateway_capture_reviews", "gateway_payment_claims"];
const SUBSCRIPTION_COLLECTIONS = ["subscription_plans", "owner_subscriptions"];
const countOf = async (names: string[]) => (await Promise.all(names.map((name) => mongoose.connection.db!.collection(name).countDocuments()))).reduce((a, b) => a + b, 0);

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

export function coreOperations({ wallet, cars, stations }: CoreDependencies): ReadonlyMap<string, CoreOperation> {
  return new Map<string, CoreOperation>([
    // The wallet is the wallet service's. This one stays here, because which holds are older than the booking service is known here.
    ["wallet.dueHolds", async (cutoff: Date, now: Date) => await withoutOlderBookings(await wallet.dueHolds(cutoff, now))],
    // Asked by the wallet service before it serves anything: balances still here have to be brought over first.
    ["wallet.legacyCount", async () => await mongoose.connection.db!.collection("wallets").countDocuments()],
    // The same question from the payment service, about plan payments, and from the subscription service, about plans.
    ["payment.legacyCount", () => countOf(PAYMENT_COLLECTIONS)],
    ["subscription.legacyCount", () => countOf(SUBSCRIPTION_COLLECTIONS)],
    ["cars.findOwned", (userId, carId) => cars.findOwned(userId, carId)],
    ["stations.findApprovedById", (stationId) => stations.findApprovedById(stationId)],
    ["stations.findApprovedByIds", (ids) => stations.findApprovedByIds(ids)],
    ["stations.findByOwner", (ownerId) => stations.findByOwner(ownerId)],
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
