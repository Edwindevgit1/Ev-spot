/*
 * What the booking service (booking-service/) may ask of this server: the wallet, the platform commission, a driver's car,
 * and which stations can be booked. A fixed list, nothing else. Every money operation here is keyed, so the booking service
 * can repeat it after a lost answer. The wallet's unkeyed pay, refund and earn are deliberately not offered.
 */
import mongoose from "mongoose";
import { Booking } from "../../booking/models/booking.model.js";
import type { CarRepository } from "../../car/repositories/car.repository.js";
import type { StationRepository } from "../../station/repositories/station.repository.js";
import type { CommissionService } from "../../subscription/services/commission.service.js";
import type { IRequestHold, IWallet } from "../../wallet/models/wallet.model.js";
import { Wallet } from "../../wallet/models/wallet.model.js";
import type { WalletService } from "../../wallet/services/wallet.service.js";

export interface CoreDependencies {
  wallet: WalletService;
  commission: CommissionService;
  cars: CarRepository;
  stations: StationRepository;
  ownerSubscribed: (ownerId: string) => Promise<boolean>;
}

export type CoreOperation = (...args: any[]) => Promise<unknown>;

type Holds = { userId: unknown; requestHolds?: IRequestHold[] };

/**
 * A fee held for a booking that was made before the booking service existed, and has not been brought over to it, must not
 * be handed to it as abandoned: it would find no booking and give the money back. Such a booking is one here that the
 * booking service never sent (it has no mirrorVersion).
 */
async function withoutOlderBookings(wallets: Holds[]): Promise<Holds[]> {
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
  const walletOperation =
    (name: keyof WalletService): CoreOperation =>
    (...args) =>
      (wallet[name] as CoreOperation).apply(wallet, args);
  const keyed = [
    "payForRequest",
    "refundForRequest",
    "refundBookingFee",
    "recordFeeTaken",
    "adoptHold",
    "releaseAbandonedHold",
    "writeAbandonedLines",
    "deferHold",
    "isFeeReleased",
    "settleRequest",
    "requestHoldState",
    "debitEnergyOnce",
    "fenceEnergyDebit",
    "markerSeq",
    "energyDebitExists",
    "settleEnergyMarker",
    "recordEnergyDebit",
    "creditEnergyOnce",
    "recordEnergyCredit",
    "refundOnce",
  ] as const;

  return new Map<string, CoreOperation>([
    ...keyed.map((name): [string, CoreOperation] => [`wallet.${name}`, walletOperation(name)]),
    [
      "wallet.dueHolds",
      async (cutoff: Date, now: Date) => {
        const due: Holds[] = [];
        for await (const w of wallet.dueHolds(cutoff, now) as AsyncIterable<IWallet>) due.push({ userId: w.userId, requestHolds: w.requestHolds ?? [] });
        return await withoutOlderBookings(due);
      },
    ],
    // For the operator's report of what is still owed (booking-service `npm run obligations:report`). Read only.
    ["wallet.openHolds", async () => await Wallet.find({ requestHolds: { $elemMatch: { $or: [{ state: "held" }, { owesLines: true }] } } }, { userId: 1, requestHolds: 1 }).lean()],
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
