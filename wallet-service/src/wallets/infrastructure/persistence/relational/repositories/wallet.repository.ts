/*
 * Every change to a wallet locks its row, decides, and writes in one transaction (see change()). So of any number of
 * workers exactly one sees a fee or a payment as not yet taken.
 */
import { Injectable } from "@nestjs/common";
import { type LineFilter, WalletRepository } from "../../wallet.repository";
import type { ObjectId } from "bson";
import { MARKER_RETENTION_MS } from "../../../../../constants/limits";
import { DatabaseService } from "../../../../../database/database.service";
import type { IEnergyMarker, IRequestHold, IWallet, IWalletTransaction, WalletTxnType } from "../../../../domain/wallet";
import { holdFrom, lineFrom, type LineRow, markerFrom, newId, oid, walletFrom, type WalletRow } from "../mappers/wallet.mapper";

/** A hold as the row keeps it (dates and ids as text). */
type StoredHold = Omit<IRequestHold, "at" | "retryAt" | "bookingId"> & { at?: string; retryAt?: string; bookingId?: string };

/** The WHERE clause and values for a ledger filter. */
function where(filter: LineFilter): { sql: string[]; values: unknown[] } {
  const sql: string[] = [];
  const values: unknown[] = [];
  for (const column of ["type", "direction"] as const) {
    if (filter[column]) sql.push(`${column} = $${values.push(filter[column])}`);
  }
  return { sql, values };
}
const clause = (sql: string[]) => (sql.length ? `WHERE ${sql.join(" AND ")}` : "");

const emptyTotals = (): Record<WalletTxnType, number> => ({ topup: 0, booking: 0, refund: 0, earning: 0, subscription: 0 });

@Injectable()
export class WalletRelationalRepository implements WalletRepository {
  constructor(private readonly database: DatabaseService) {}

  /**
   * Locks the account's wallet, lets `apply` change it, and saves it, as one transaction. `apply` returns undefined to
   * leave the wallet untouched. Returns the wallet as saved, or null when nothing was changed or there is no wallet.
   * Times come from this process, not the database: they are compared with other times taken here (the money report).
   */
  private async change(userId: string, apply: (row: WalletRow) => true | undefined, create = false): Promise<IWallet | null> {
    return await this.database.transaction(async (client) => {
      if (create) await client.query("INSERT INTO wallets (id, user_id) VALUES ($1, $2) ON CONFLICT (user_id) DO NOTHING", [newId(), userId]);
      const { rows } = await client.query<WalletRow>("SELECT * FROM wallets WHERE user_id = $1 FOR UPDATE", [userId]);
      const row = rows[0];
      if (!row || !apply(row)) return null;
      const saved = await client.query<WalletRow>(
        `UPDATE wallets SET balance_paise = $2, request_holds = $3, energy_markers = $4, energy_fences = $5, marker_seq = $6, marker_floor = $7, updated_at = $8
         WHERE id = $1 RETURNING *`,
        [row.id, row.balance_paise, JSON.stringify(row.request_holds), JSON.stringify(row.energy_markers), JSON.stringify(row.energy_fences), row.marker_seq, row.marker_floor, new Date()],
      );
      return walletFrom(saved.rows[0]!);
    });
  }

  private async find(userId: string): Promise<WalletRow | null> {
    const { rows } = await this.database.query<WalletRow>("SELECT * FROM wallets WHERE user_id = $1", [userId]);
    return rows[0] ?? null;
  }

  private async lines(sql: string, values: unknown[]): Promise<IWalletTransaction[]> {
    const { rows } = await this.database.query<LineRow>(sql, values);
    return rows.map(lineFrom);
  }

  async ensure(userId: string): Promise<IWallet> {
    await this.database.query("INSERT INTO wallets (id, user_id) VALUES ($1, $2) ON CONFLICT (user_id) DO NOTHING", [newId(), userId]);
    return walletFrom((await this.find(userId))!);
  }

  async debit(userId: string, amountPaise: number): Promise<IWallet | null> {
    return await this.change(userId, (w) => {
      if (w.balance_paise < amountPaise) return undefined;
      w.balance_paise -= amountPaise;
      return true;
    });
  }

  async holdForRequest(
    userId: string,
    amountPaise: number,
    key: string,
    gen: number,
    bookingId?: ObjectId,
  ): Promise<{ status: "held" | "already_held" | "settled" | "fenced" | "insufficient"; wallet?: IWallet }> {
    // An older server dropped entries after a while. A key whose entry went that way carries on counting from its history
    // lines, so its new fee gets lines of its own and an old refund line is never read as this fee's.
    const cycle = await this.nextCycle(userId, key);
    const taken = () => (bookingId ? { at: new Date().toISOString(), bookingId: bookingId.toString() } : {});
    let status: "held" | "already_held" | "settled" | "fenced" | "insufficient" = "insufficient";
    const wallet = await this.change(userId, (w) => {
      const holds = w.request_holds as StoredHold[];
      const entry = holds.find((h) => h.key === key);
      const covered = w.balance_paise >= amountPaise;
      if (!entry) {
        if (!covered) return undefined;
        w.balance_paise -= amountPaise;
        holds.push({ key, gen, state: "held", cycle, ...taken() });
        status = "held";
        return true;
      }
      if (entry.gen < gen && entry.state === "held") {
        entry.gen = gen;
        if (bookingId) entry.bookingId = bookingId.toString();
        status = "already_held";
        return true;
      }
      if (entry.gen < gen && entry.state === "released" && covered) {
        w.balance_paise -= amountPaise;
        // A new fee: its own time, and nothing left of an earlier one's troubles.
        const { owesLines: _o, lined: _l, attempts: _a, retryAt: _r, lastError: _e, ...rest } = entry;
        holds[holds.indexOf(entry)] = { ...rest, cycle: (entry.cycle ?? 0) + 1, gen, state: "held", ...taken() };
        status = "held";
        return true;
      }
      if (entry.gen > gen || (entry.gen === gen && entry.state === "released")) status = "fenced";
      else if (entry.state === "settled") status = "settled";
      else status = entry.gen === gen ? "already_held" : "insufficient";
      return undefined;
    });
    return wallet ? { status, wallet } : { status };
  }

  /** One more than the highest cycle the history has a line for under this key; 0 for a key with none. */
  private async nextCycle(userId: string, key: string): Promise<number> {
    // Every `key#<cycle>`: "$" is the character after "#".
    const { rows } = await this.database.query<{ request_key: string }>(
      "SELECT request_key FROM wallet_transactions WHERE user_id = $1 AND type IN ('booking','refund') AND request_key >= $2 AND request_key < $3",
      [userId, `${key}#`, `${key}$`],
    );
    return rows.reduce((next, l) => Math.max(next, Number(l.request_key.slice(key.length + 1)) + 1 || 0), 0);
  }

  /** Changes the one entry that matches, with the wallet locked. Null when there is none. */
  private changeHold(userId: string, matches: (h: StoredHold) => boolean, apply: (h: StoredHold, w: WalletRow) => void): Promise<IWallet | null> {
    return this.change(userId, (w) => {
      const entry = (w.request_holds as StoredHold[]).find(matches);
      if (!entry) return undefined;
      apply(entry, w);
      return true;
    });
  }

  async releaseForRequest(userId: string, amountPaise: number, key: string, gen: number): Promise<IWallet | null> {
    return await this.changeHold(
      userId,
      (h) => h.key === key && h.gen <= gen && h.state === "held",
      (h, w) => {
        w.balance_paise += amountPaise;
        h.state = "released";
        h.gen = gen;
      },
    );
  }

  async settleRequest(userId: string, key: string, gen: number): Promise<boolean> {
    return !!(await this.changeHold(
      userId,
      (h) => h.key === key && h.gen <= gen && h.state === "held",
      (h) => {
        h.state = "settled";
        h.gen = gen;
      },
    ));
  }

  async releaseForBooking(userId: string, amountPaise: number, key: string, cycle: number): Promise<IWallet | null> {
    return await this.changeHold(
      userId,
      // Only the booking's own cycle: an older booking can never give back the fee of a newer one. Entries from before cycles existed have none, and count as 0.
      (h) => h.key === key && (h.cycle ?? 0) === cycle && (h.state === "held" || h.state === "settled"),
      (h, w) => {
        w.balance_paise += amountPaise;
        h.state = "released";
      },
    );
  }

  async creditUntracked(userId: string, amountPaise: number, key: string, cycle: number): Promise<IWallet | null> {
    return await this.change(userId, (w) => {
      if ((w.request_holds as StoredHold[]).some((h) => h.key === key)) return undefined;
      w.balance_paise += amountPaise;
      w.request_holds.push({ key, gen: 0, state: "released", cycle });
      return true;
    });
  }

  async *dueHolds(cutoff: Date, now: Date): AsyncIterable<Pick<IWallet, "userId" | "requestHolds">> {
    const due = `SELECT id, user_id, request_holds FROM wallets w WHERE id > $3 AND EXISTS (
        SELECT 1 FROM jsonb_array_elements(w.request_holds) h
        WHERE ((h->>'state' = 'held' AND (h->>'at')::timestamptz <= $1) OR h->'owesLines' = 'true')
          AND (h->>'retryAt' IS NULL OR (h->>'retryAt')::timestamptz <= $2))
      ORDER BY id LIMIT 200`;
    let after = "";
    for (;;) {
      const { rows } = await this.database.query<WalletRow>(due, [cutoff, now, after]);
      for (const row of rows) yield { userId: walletFrom({ ...row, energy_markers: [], energy_fences: [] }).userId, requestHolds: row.request_holds.map(holdFrom) };
      if (rows.length < 200) return;
      after = rows.at(-1)!.id;
    }
  }

  async openHolds(): Promise<Pick<IWallet, "_id" | "userId" | "requestHolds">[]> {
    const { rows } = await this.database.query<WalletRow>(
      "SELECT id, user_id, request_holds FROM wallets w WHERE EXISTS (SELECT 1 FROM jsonb_array_elements(w.request_holds) h WHERE h->>'state' = 'held' OR h->'owesLines' = 'true') ORDER BY id",
    );
    return rows.map((r) => ({ _id: oid(r.id), userId: oid(r.user_id), requestHolds: r.request_holds.map(holdFrom) }));
  }

  async adoptHold(userId: string, key: string, gen: number): Promise<boolean> {
    return !!(await this.changeHold(
      userId,
      (h) => h.key === key && h.gen < gen && h.state === "held",
      (h) => {
        h.gen = gen;
      },
    ));
  }

  async releaseAbandonedHold(userId: string, amountPaise: number, key: string, gen: number): Promise<IWallet | null> {
    return await this.changeHold(
      userId,
      (h) => h.key === key && h.gen <= gen && h.state === "held",
      (h, w) => {
        w.balance_paise += amountPaise;
        Object.assign(h, { state: "released", gen, owesLines: true });
      },
    );
  }

  async clearHoldWork(userId: string, key: string): Promise<void> {
    await this.changeHold(
      userId,
      (h) => h.key === key,
      (h) => {
        delete h.owesLines;
        delete h.attempts;
        delete h.retryAt;
        delete h.lastError;
      },
    );
  }

  async deferHold(userId: string, key: string, attempts: number, retryAt: Date, reason: string): Promise<void> {
    await this.changeHold(
      userId,
      (h) => h.key === key,
      (h) => void Object.assign(h, { attempts, retryAt: retryAt.toISOString(), lastError: reason.slice(0, 200) }),
    );
  }

  async holdEntries(userId: string): Promise<Pick<IRequestHold, "key" | "gen" | "state" | "cycle" | "owesLines" | "lined">[]> {
    const wallet = await this.find(userId);
    return ((wallet?.request_holds ?? []) as StoredHold[]).map(({ key, gen, state, cycle, owesLines, lined }) => ({
      key,
      gen,
      state,
      cycle,
      ...(owesLines ? { owesLines } : {}),
      ...(lined ? { lined } : {}),
    }));
  }

  async markHoldLined(userId: string, key: string, cycle: number): Promise<void> {
    await this.changeHold(
      userId,
      (h) => h.key === key && h.state === "released" && (h.cycle ?? 0) === cycle,
      (h) => {
        h.lined = true;
      },
    );
  }

  async refundLineExists(userId: string, requestKey: string): Promise<boolean> {
    return !!(await this.findLine(userId, "refund", requestKey));
  }

  async holdEntry(userId: string, key: string): Promise<IRequestHold | null> {
    const entry = ((await this.find(userId))?.request_holds as StoredHold[] | undefined)?.find((h) => h.key === key);
    return entry ? holdFrom(entry) : null;
  }

  async debitEnergyOnce(
    userId: string,
    amountPaise: number,
    key: string,
    now: Date,
    gen = 1,
    seen?: number,
  ): Promise<{ status: "debited" | "already"; marker: IEnergyMarker } | { status: "insufficient" } | { status: "fenced" }> {
    const noted = seen ?? (await this.markerSeq(userId));
    const wallet = await this.applyEnergyOnce(userId, -amountPaise, amountPaise, key, now, noted, (w) => w.balance_paise >= amountPaise && !w.energy_fences.some((f) => f.key === key && f.gen >= gen));
    if (wallet) return { status: "debited", marker: { key, amountPaise, balanceAfterPaise: wallet.balancePaise, at: now } };
    const marker = await this.energyMarker(userId, key);
    if (marker) return { status: "already", marker };
    // Stopped by a fence, or too old to be trusted (see IWallet.markerFloor): either way this attempt may not debit.
    const row = await this.find(userId);
    return row && (row.marker_floor > noted || row.energy_fences.some((f) => f.key === key && f.gen >= gen)) ? { status: "fenced" } : { status: "insufficient" };
  }

  async fenceEnergyDebit(userId: string, key: string, gen: number): Promise<boolean> {
    return !!(await this.change(
      userId,
      (w) => {
        if (w.energy_markers.some((m) => m.key === key)) return undefined;
        const earlier = w.energy_fences.find((f) => f.key === key)?.gen ?? gen;
        w.energy_fences = [...w.energy_fences.filter((f) => f.key !== key), { key, gen: Math.max(earlier, gen) }];
        return true;
      },
      true,
    ));
  }

  async energyDebitFenced(userId: string, key: string, gen: number): Promise<boolean> {
    return !!(await this.find(userId))?.energy_fences.some((f) => f.key === key && f.gen >= gen);
  }

  async creditEnergyOnce(userId: string, amountPaise: number, key: string, now: Date, seen?: number): Promise<{ status: "credited" | "already"; marker: IEnergyMarker } | { status: "stale" }> {
    await this.ensure(userId);
    const noted = seen ?? (await this.markerSeq(userId));
    const wallet = await this.applyEnergyOnce(userId, amountPaise, amountPaise, key, now, noted);
    if (wallet) return { status: "credited", marker: { key, amountPaise, balanceAfterPaise: wallet.balancePaise, at: now } };
    const marker = await this.energyMarker(userId, key);
    if (marker) return { status: "already", marker };
    if (((await this.find(userId))?.marker_floor ?? 0) > noted) return { status: "stale" };
    throw new Error(`The wallet could not record the energy payout ${key}.`);
  }

  /**
   * The balance change and the marker for `key` in one atomic change, only while no marker for the key exists and no marker
   * settled after `seen` has been dropped (markerFloor). Markers that are settled and older than the retention are dropped at
   * the same time, which raises the floor past them; an unsettled marker is never dropped. Null when it may not be applied.
   */
  private async applyEnergyOnce(
    userId: string,
    deltaPaise: number,
    amountPaise: number,
    key: string,
    now: Date,
    seen: number,
    allowed: (w: WalletRow) => boolean = () => true,
  ): Promise<IWallet | null> {
    const cutoff = now.getTime() - MARKER_RETENTION_MS;
    return await this.change(userId, (w) => {
      if (!allowed(w) || w.energy_markers.some((m) => m.key === key) || w.marker_floor > seen) return undefined;
      const old = (m: any) => m.settled === true && Date.parse(m.at) < cutoff;
      const numbered = (m: any) => m.settledSeq > 0;
      const dropped = w.energy_markers.filter((m) => old(m) && numbered(m));
      // Settled before settlements were numbered: it is given a number now, and dropped by a later write.
      const unnumbered = w.energy_markers.some((m) => old(m) && !numbered(m));
      const nextSeq = w.marker_seq + 1;
      w.balance_paise += deltaPaise;
      w.marker_floor = Math.max(w.marker_floor, ...dropped.map((m) => m.settledSeq as number));
      w.energy_markers = w.energy_markers.filter((m) => !dropped.includes(m)).map((m) => (old(m) && !numbered(m) ? { ...m, settledSeq: nextSeq } : m));
      w.energy_markers.push({ key, amountPaise, balanceAfterPaise: w.balance_paise, at: now.toISOString() });
      if (unnumbered) w.marker_seq = nextSeq;
      return true;
    });
  }

  async settleEnergyMarker(userId: string, key: string): Promise<void> {
    await this.change(userId, (w) => {
      if (!w.energy_markers.some((m) => m.key === key)) return undefined;
      w.marker_seq += 1;
      w.energy_markers = w.energy_markers.map((m) => (m.key === key && m.settled !== true ? { ...m, settled: true, settledSeq: w.marker_seq } : m));
      w.energy_fences = w.energy_fences.filter((f) => f.key !== key);
      return true;
    });
  }

  async markerSeq(userId: string): Promise<number> {
    return (await this.find(userId))?.marker_seq ?? 0;
  }

  async energyMarker(userId: string, key: string): Promise<IEnergyMarker | null> {
    const marker = (await this.find(userId))?.energy_markers.find((m) => m.key === key);
    return marker ? markerFrom(marker) : null;
  }

  async findLine(userId: string, type: WalletTxnType, requestKey: string): Promise<IWalletTransaction | null> {
    return (await this.lines("SELECT * FROM wallet_transactions WHERE user_id = $1 AND type = $2 AND request_key = $3 LIMIT 1", [userId, type, requestKey]))[0] ?? null;
  }

  async recordOnce(data: Parameters<WalletRepository["record"]>[0] & { requestKey: string }): Promise<string> {
    try {
      return await this.record(data);
    } catch (e) {
      // 23505: unique_violation.
      if ((e as { code?: string }).code !== "23505") throw e;
      const line = await this.findLine(data.userId.toString(), data.type, data.requestKey);
      if (!line) throw e;
      return line._id.toString();
    }
  }

  async credit(userId: string, amountPaise: number): Promise<IWallet> {
    const { rows } = await this.database.query<WalletRow>(
      `INSERT INTO wallets (id, user_id, balance_paise, created_at, updated_at) VALUES ($1, $2, $3, $4, $4)
       ON CONFLICT (user_id) DO UPDATE SET balance_paise = wallets.balance_paise + EXCLUDED.balance_paise, updated_at = EXCLUDED.updated_at
       RETURNING *`,
      [newId(), userId, amountPaise, new Date()],
    );
    return walletFrom(rows[0]!);
  }

  async record(data: {
    userId: string | ObjectId;
    type: WalletTxnType;
    direction: "credit" | "debit";
    amountPaise: number;
    balanceAfterPaise: number;
    note: string;
    bookingId?: ObjectId;
    requestKey?: string;
  }): Promise<string> {
    const id = newId();
    await this.database.query(
      `INSERT INTO wallet_transactions (id, user_id, type, direction, amount_paise, balance_after_paise, note, booking_id, request_key, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $10)`,
      [id, data.userId.toString(), data.type, data.direction, data.amountPaise, data.balanceAfterPaise, data.note, data.bookingId?.toString() ?? null, data.requestKey ?? null, new Date()],
    );
    return id;
  }

  async creditOnce(data: { userId: string; type: WalletTxnType; amountPaise: number; note: string; requestKey: string }): Promise<{ added: boolean; balanceAfterPaise: number } | null> {
    return await this.database.transaction(async (client) => {
      const now = new Date();
      await client.query("INSERT INTO wallets (id, user_id) VALUES ($1, $2) ON CONFLICT (user_id) DO NOTHING", [newId(), data.userId]);
      // The lock comes first: of two calls with one key, the second sees the first one's line.
      const { rows } = await client.query<Pick<WalletRow, "id" | "balance_paise">>("SELECT id, balance_paise FROM wallets WHERE user_id = $1 FOR UPDATE", [data.userId]);
      const wallet = rows[0]!;
      const earlier = await client.query<Pick<LineRow, "amount_paise" | "balance_after_paise">>(
        "SELECT amount_paise, balance_after_paise FROM wallet_transactions WHERE user_id = $1 AND type = $2 AND request_key = $3",
        [data.userId, data.type, data.requestKey],
      );
      const line = earlier.rows[0];
      if (line) return line.amount_paise === data.amountPaise ? { added: false, balanceAfterPaise: line.balance_after_paise } : null;
      const balanceAfterPaise = wallet.balance_paise + data.amountPaise;
      await client.query("UPDATE wallets SET balance_paise = $2, updated_at = $3 WHERE id = $1", [wallet.id, balanceAfterPaise, now]);
      await client.query(
        `INSERT INTO wallet_transactions (id, user_id, type, direction, amount_paise, balance_after_paise, note, request_key, created_at, updated_at)
         VALUES ($1, $2, $3, 'credit', $4, $5, $6, $7, $8, $8)`,
        [newId(), data.userId, data.type, data.amountPaise, balanceAfterPaise, data.note, data.requestKey, now],
      );
      return { added: true, balanceAfterPaise };
    });
  }

  async listTransactions(userId: string, limit = 50): Promise<IWalletTransaction[]> {
    return await this.lines("SELECT * FROM wallet_transactions WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2", [userId, limit]);
  }

  async listLedger(filter: LineFilter, before: { at: Date; id: ObjectId } | undefined, limit: number): Promise<IWalletTransaction[]> {
    const { sql, values } = where(filter);
    if (before) sql.push(`(created_at, id) < ($${values.push(before.at)}, $${values.push(before.id.toString())})`);
    return await this.lines(`SELECT * FROM wallet_transactions ${clause(sql)} ORDER BY created_at DESC, id DESC LIMIT $${values.push(limit + 1)}`, values);
  }

  async listLedgerPage(filter: LineFilter, skip: number, limit: number): Promise<IWalletTransaction[]> {
    const { sql, values } = where(filter);
    return await this.lines(`SELECT * FROM wallet_transactions ${clause(sql)} ORDER BY created_at DESC, id DESC OFFSET $${values.push(skip)} LIMIT $${values.push(limit)}`, values);
  }

  async countLedger(filter: LineFilter): Promise<number> {
    const { sql, values } = where(filter);
    return (await this.database.query<{ n: number }>(`SELECT count(*) AS n FROM wallet_transactions ${clause(sql)}`, values)).rows[0]!.n;
  }

  private async totals(condition: string, values: unknown[]): Promise<Record<WalletTxnType, number>> {
    const { rows } = await this.database.query<{ type: WalletTxnType; total: number }>(`SELECT type, sum(amount_paise)::bigint AS total FROM wallet_transactions ${condition} GROUP BY type`, values);
    const totals = emptyTotals();
    for (const r of rows) totals[r.type] = r.total;
    return totals;
  }

  async platformTotalsByType(): Promise<Record<WalletTxnType, number>> {
    return await this.totals("", []);
  }

  async balanceOf(userId: string): Promise<number> {
    return (await this.find(userId))?.balance_paise ?? 0;
  }

  async listRefunds(userId: string, limit = 50): Promise<IWalletTransaction[]> {
    return await this.lines("SELECT * FROM wallet_transactions WHERE user_id = $1 AND type = 'refund' ORDER BY created_at DESC, id DESC LIMIT $2", [userId, limit]);
  }

  async totalsByType(userId: string): Promise<Record<WalletTxnType, number>> {
    return await this.totals("WHERE user_id = $1", [userId]);
  }
}
