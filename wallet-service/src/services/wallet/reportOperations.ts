/*
 * What the money reconciliation report (the payment service's) reads of wallets and their history: records in id order, a
 * page at a time, only the fields it compares. Nothing is written.
 */
import { pool } from "../../config/db";
import { holdFrom, lineFrom, type LineRow, markerFrom, oid, type WalletRow } from "../../repositories/wallet.rows";
import type { WalletOperation } from "./walletOperations";

/** The most records one call answers. */
export const REPORT_PAGE = 2000;

/** One page after `after`, of one account's records when `userId` is given. */
async function page<Row extends object>(table: "wallets" | "wallet_transactions", after: unknown, limit: unknown, userId: unknown): Promise<Row[]> {
  const size = Math.min(Math.max(Number(limit) || REPORT_PAGE, 1), REPORT_PAGE);
  const { rows } = await pool().query<Row>(`SELECT * FROM ${table} WHERE ($1::text IS NULL OR user_id = $1) AND id > $2 ORDER BY id LIMIT $3`, [
    userId ? String(userId) : null,
    after ? String(after) : "",
    size,
  ]);
  return rows;
}

const pick = <T extends object, K extends keyof T>(o: T, keys: readonly K[]) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));

const wallets: WalletOperation = async (after, limit, userId) =>
  (await page<WalletRow>("wallets", after, limit, userId)).map((r) => ({
    _id: oid(r.id),
    userId: oid(r.user_id),
    balancePaise: r.balance_paise,
    updatedAt: r.updated_at,
    requestHolds: r.request_holds.map((h) => pick(holdFrom(h), ["key", "state", "cycle", "at", "bookingId", "owesLines"])),
    energyMarkers: r.energy_markers.map((m) => pick(markerFrom(m), ["key", "amountPaise", "at", "settled"])),
  }));

const lines: WalletOperation = async (after, limit, userId) =>
  (await page<LineRow>("wallet_transactions", after, limit, userId)).map((r) =>
    pick(lineFrom(r), ["_id", "userId", "type", "direction", "amountPaise", "bookingId", "requestKey", "note", "createdAt"]),
  );

export const reportOperations: [string, WalletOperation][] = [
  ["records.wallets", wallets],
  ["records.lines", lines],
  ["records.count", async () => (await pool().query<{ n: number }>("SELECT (SELECT count(*) FROM wallets) + (SELECT count(*) FROM wallet_transactions) AS n")).rows[0]!.n],
];
