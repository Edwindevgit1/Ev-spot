import { ObjectId } from "bson";

/** topup, booking and refund are the driver's. earning is money an owner is paid for a booking. subscription is an owner paying a plan. */
export const WALLET_TXN_TYPES = ["topup", "booking", "refund", "earning", "subscription"] as const;
export type WalletTxnType = (typeof WALLET_TXN_TYPES)[number];

export interface IRequestHold {
  key: string;
  gen: number;
  state: "held" | "released" | "settled";
  /** How many times the fee was given back and taken again under this key. Its history lines are numbered by it. */
  cycle?: number;
  /** When the fee of this cycle was taken; kept when a retry takes the request over. Absent on holds made before it existed. */
  at?: Date;
  /** The booking id the fee was taken for. */
  bookingId?: ObjectId;
  /** Set in the change that gives an abandoned fee back, until its history lines are written. */
  owesLines?: boolean;
  /** Set on a released entry once its refund line is known to be in the history (see repairHoldHistory). */
  lined?: boolean;
  /** Set only while giving an abandoned fee back keeps failing (see HoldReconciler). */
  attempts?: number;
  retryAt?: Date;
  lastError?: string;
}

/**
 * Proof that one energy payment's money moved: a debit from the driver, or the matching credit to the owner. It is written in the
 * same atomic change as the balance, so it exists exactly when the money moved. The key is `energy:<sessionId>` for the
 * driver's debit and `energy:<sessionId>#earn` for the owner's credit.
 */
export interface IEnergyMarker {
  key: string;
  amountPaise: number;
  /** The balance right after the change, so the history line is written truthfully even by a later attempt. */
  balanceAfterPaise: number;
  at: Date;
  /** Set once the payment or payout this marker proves is fully finished. Only a settled marker can ever be dropped. */
  settled?: boolean;
  /** The wallet's `markerSeq` at the moment it was settled: the order in which markers became droppable. */
  settledSeq?: number;
}

/** One wallet per driver. The balance is in paise (1/100 rupee). */
export interface IWallet {
  _id: ObjectId;
  userId: ObjectId;
  balancePaise: number;
  /**
   * The state of the booking fee for each idempotency key, written in the same atomic change that moves the money, with the
   * generation of the request that wrote it. A worker whose generation is older than the one recorded here is stale and is
   * refused. held: the fee is taken and no booking is settled yet. released: it was given back. settled: the booking is
   * saved and holds it. Entries are never dropped: nothing limits how late a stale worker can arrive, and to it a missing entry is an unused key.
   */
  requestHolds?: IRequestHold[];
  /**
   * Markers for energy payments and payouts (see IEnergyMarker). A marker is dropped only when it is settled (its payment or payout is
   * finished) and more than 30 days old, and only when the next marker is written. An unsettled marker is kept indefinitely. Never used for the booking fee, which has its own entries above.
   */
  energyMarkers?: IEnergyMarker[];
  /**
   * Energy payment attempts that may no longer debit: for a key, every attempt of generation `gen` or older. Written before
   * a payment claim is released without money having moved, in this row so that it and the debit are decided while it is
   * locked: an attempt that stalled and wakes up later is refused. Removed once the payment for the key is finished.
   */
  energyFences?: { key: string; gen: number }[];
  /** Counts the markers settled in this wallet. A worker notes it before it reads what is owed, and shows it when it writes. */
  markerSeq?: number;
  /**
   * The highest `settledSeq` of any marker dropped so far. A worker that noted a lower `markerSeq` may have read a payment as
   * unpaid before it was settled, and the marker that would stop it may be gone: it is refused.
   */
  markerFloor?: number;
  createdAt: Date;
  updatedAt: Date;
}

/** One line of the wallet history. Amounts are positive; `direction` says which way the money went. */
export interface IWalletTransaction {
  _id: ObjectId;
  userId: ObjectId;
  type: WalletTxnType;
  direction: "credit" | "debit";
  amountPaise: number;
  balanceAfterPaise: number;
  note: string;
  bookingId?: ObjectId;
  /** The booking request's idempotency key, on the lines it caused: written once, however often the request is retried. */
  requestKey?: string;
  createdAt: Date;
  updatedAt: Date;
}
