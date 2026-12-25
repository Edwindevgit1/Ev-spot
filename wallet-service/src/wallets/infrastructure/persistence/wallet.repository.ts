import type { ObjectId } from "bson";
import type { IEnergyMarker, IRequestHold, IWallet, IWalletTransaction, WalletTxnType } from "../../domain/wallet";

export type LineFilter = { type?: WalletTxnType; direction?: "credit" | "debit" };

/** The wallets and their history. Every change to a wallet is one atomic step: of any number of workers exactly one sees a fee or a payment as not yet taken. */
export abstract class WalletRepository {
  /** The driver's wallet, created with a zero balance the first time it is needed. */
  abstract ensure(userId: string): Promise<IWallet>;

  /** Takes the amount only when the balance covers it, in one step. Null when it does not. */
  abstract debit(userId: string, amountPaise: number): Promise<IWallet | null>;

  /**
   * The booking fee for a request key, taken at most once, by the request with the newest generation `gen` (the claim's
   * generation, which only grows). All of it is decided with the wallet row locked, so no two workers can both win:
   *  - no entry for the key: take the fee and record {key, gen, held}.
   *  - an older generation holds it: adopt it (record the new generation); nothing is taken again.
   *  - an older generation gave it back: take it again under the new generation (a new attempt).
   * Everything else is refused without touching the wallet: the same generation again (already_held), a booking already
   * settled (settled), a newer generation owns the key (fenced: this worker is stale), or too little money (insufficient).
   */
  abstract holdForRequest(
    userId: string,
    amountPaise: number,
    key: string,
    gen: number,
    bookingId?: ObjectId,
  ): Promise<{ status: "held" | "already_held" | "settled" | "fenced" | "insufficient"; wallet?: IWallet }>;

  /** Gives back the fee held for this key, once, and by the generation that holds it or a newer one (an older, stale worker is refused). Null when nothing is held for it. */
  abstract releaseForRequest(userId: string, amountPaise: number, key: string, gen: number): Promise<IWallet | null>;

  /** The booking is saved and holds the fee: record that, only for the generation that holds it. False when this worker is not the holder. */
  abstract settleRequest(userId: string, key: string, gen: number): Promise<boolean>;

  /**
   * Gives the booking fee back because the booking itself was rejected or cancelled, by flipping the key's entry to released
   * in the same atomic change as the credit. Whatever generation holds it. Of the workers and cleanups that could give this
   * fee back (a refusing request worker, an owner rejection, an expiry, a cancellation), exactly one flips the entry, so the
   * fee returns once. Null when it was already given back or is not tracked.
   */
  abstract releaseForBooking(userId: string, amountPaise: number, key: string, cycle: number): Promise<IWallet | null>;

  /**
   * Credits a booking fee that has no entry any more (an older server dropped it) and has no refund line either, and writes the evidence
   * in the same atomic change: a released entry for this key and cycle. So whatever happens next (a crash before the history
   * line, a retry, another close), the fee is credited once: a second call finds the entry and credits nothing. Null when an
   * entry for the key exists (use releaseForBooking) .
   */
  abstract creditUntracked(userId: string, amountPaise: number, key: string, cycle: number): Promise<IWallet | null>;

  /**
   * The wallets with a fee for the reconciler to look at: held since `cutoff` or before, or given back with its history lines
   * still to write, and not waiting out a failed try. Holds with no time (from before it was kept) are never returned.
   */
  abstract dueHolds(cutoff: Date, now: Date): AsyncIterable<Pick<IWallet, "userId" | "requestHolds">>;

  /** Every wallet with a fee still held, or with history lines still owed. For the operator's report. */
  abstract openHolds(): Promise<Pick<IWallet, "_id" | "userId" | "requestHolds">[]>;

  /** Moves a held fee to a newer generation, so the worker that had it can neither settle it nor give it back. Takes no money. */
  abstract adoptHold(userId: string, key: string, gen: number): Promise<boolean>;

  /** As releaseForRequest, for a fee nobody is coming back for: the same change notes that the history lines are still owed. */
  abstract releaseAbandonedHold(userId: string, amountPaise: number, key: string, gen: number): Promise<IWallet | null>;

  /** Nothing is left to do for this key's abandoned fee. */
  abstract clearHoldWork(userId: string, key: string): Promise<void>;

  abstract deferHold(userId: string, key: string, attempts: number, retryAt: Date, reason: string): Promise<void>;

  /** The key entries of a wallet, oldest first: which fee is in which state (the reconciler's own fields are left out). */
  abstract holdEntries(userId: string): Promise<Pick<IRequestHold, "key" | "gen" | "state" | "cycle" | "owesLines" | "lined">[]>;

  /** Notes that a released entry's refund line is in the history, so it is not looked for again. */
  abstract markHoldLined(userId: string, key: string, cycle: number): Promise<void>;

  /** True when the history holds a refund line for this request key (`key#cycle`). History is never trimmed. */
  abstract refundLineExists(userId: string, requestKey: string): Promise<boolean>;

  /** What the wallet records for this key, whoever wrote it. */
  abstract holdEntry(userId: string, key: string): Promise<IRequestHold | null>;

  /**
   * Takes an energy payment from the driver, at most once for this key, however often and from however many workers it is
   * called. The balance check, the debit and the marker are ONE atomic change, so the marker exists exactly when the money
   * moved. `debited`: this call took it. `already`: an earlier call did (the marker says how much, and the balance then);
   * nothing is taken again. `insufficient`: the balance is short and there is no marker; nothing moved.
   * `fenced`: the attempt of this generation had its claim released (see fenceEnergyDebit); nothing moved.
   */
  abstract debitEnergyOnce(
    userId: string,
    amountPaise: number,
    key: string,
    now: Date,
    gen?: number,
    seen?: number,
  ): Promise<{ status: "debited" | "already"; marker: IEnergyMarker } | { status: "insufficient" } | { status: "fenced" }>;

  /**
   * Stops every debit for `key` by an attempt of generation `gen` or older, in one atomic change that only applies while no
   * money has moved for the key. False when it already has: the attempt must then be finished, never released.
   */
  abstract fenceEnergyDebit(userId: string, key: string, gen: number): Promise<boolean>;

  /** Whether a fence stands against this key for generation `gen`. Fences are removed only once a key's money has moved. */
  abstract energyDebitFenced(userId: string, key: string, gen: number): Promise<boolean>;

  /**
   * Credits an energy payout to the owner, at most once for this key, with its marker in the same atomic change (as above).
   * The owner's wallet is created first if they have none. `credited` or `already`.
   */
  abstract creditEnergyOnce(userId: string, amountPaise: number, key: string, now: Date, seen?: number): Promise<{ status: "credited" | "already"; marker: IEnergyMarker } | { status: "stale" }>;

  /** Marks the marker for `key` as settled (its payment or payout is finished), so it may be dropped once old. Repeatable. */
  abstract settleEnergyMarker(userId: string, key: string): Promise<void>;

  /** What a worker notes before it reads what is owed, and shows when it writes (see IWallet.markerFloor). */
  abstract markerSeq(userId: string): Promise<number>;

  /** The marker for this key, whoever wrote it, or null. */
  abstract energyMarker(userId: string, key: string): Promise<IEnergyMarker | null>;

  /** The history line with this type and request key, or null. History is never trimmed. */
  abstract findLine(userId: string, type: WalletTxnType, requestKey: string): Promise<IWalletTransaction | null>;

  /** Writes a history line for a request key unless it already exists. Returns the line's id either way. */
  abstract recordOnce(data: Parameters<WalletRepository["record"]>[0] & { requestKey: string }): Promise<string>;

  abstract credit(userId: string, amountPaise: number): Promise<IWallet>;

  abstract record(data: {
    userId: string | ObjectId;
    type: WalletTxnType;
    direction: "credit" | "debit";
    amountPaise: number;
    balanceAfterPaise: number;
    note: string;
    bookingId?: ObjectId;
    requestKey?: string;
  }): Promise<string>;

  /**
   * Adds money and its history line together, at most once per account, type and request key. History is never trimmed, so the
   * line itself is the proof that the money was added, however much later the call is repeated. Returns the balance after the
   * line, and whether this call added it; null when the key was used for another amount.
   */
  abstract creditOnce(data: { userId: string; type: WalletTxnType; amountPaise: number; note: string; requestKey: string }): Promise<{ added: boolean; balanceAfterPaise: number } | null>;

  abstract listTransactions(userId: string, limit?: number): Promise<IWalletTransaction[]>;

  /**
   * Every transaction on the platform, newest first, for the admin ledger. `before` is the last row of the previous page
   * (its time and id), so pages do not repeat or skip rows that share a time. Reads one extra row to tell if there is more.
   */
  abstract listLedger(filter: LineFilter, before: { at: Date; id: ObjectId } | undefined, limit: number): Promise<IWalletTransaction[]>;

  /** One page of the admin ledger by number: the `skip` newest rows before it. Same order as listLedger. */
  abstract listLedgerPage(filter: LineFilter, skip: number, limit: number): Promise<IWalletTransaction[]>;

  /** How many transactions the admin ledger filter matches, for working out the number of pages. */
  abstract countLedger(filter: LineFilter): Promise<number>;

  /** Lifetime totals over every transaction on the platform, in paise, by kind. */
  abstract platformTotalsByType(): Promise<Record<WalletTxnType, number>>;

  /** The balance without creating a wallet. Zero when the driver has never had one. */
  abstract balanceOf(userId: string): Promise<number>;

  abstract listRefunds(userId: string, limit?: number): Promise<IWalletTransaction[]>;

  /** Lifetime totals over every transaction (not just the latest page), in paise, by kind. */
  abstract totalsByType(userId: string): Promise<Record<WalletTxnType, number>>;
}
