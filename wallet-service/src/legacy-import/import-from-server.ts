/*
 * Brings the wallets and their history from a MongoDB database (the old server's, or this service's before it moved to
 * PostgreSQL) into this service's, ids included. It only adds: it never changes or removes anything on either side, and it
 * stops before writing anything if a record here disagrees with the source. It writes in one transaction.
 */
import type { Db, Document } from "mongodb";
import type pg from "pg";
import type { DatabaseService } from "../database/database.service";
import { READY_ID } from "../wallets/domain/wallet-meta";

export interface ImportReport {
  status: "done" | "already_imported" | "conflicts" | "planned";
  wallets: { server: number; alreadyHere: number; toCopy: number };
  lines: { server: number; alreadyHere: number; toCopy: number };
  /** All balances in the source, added up. */
  balancePaise: number;
  conflicts: string[];
}

type Row = Record<string, unknown> & { id: string; user_id: string };

const iso = (v: unknown): string | undefined => (v ? new Date(v as Date).toISOString() : undefined);
const text = (v: unknown): string | undefined => (v === undefined || v === null ? undefined : String(v));
/** JSON leaves out what is undefined, so only what the source has is kept. */
const json = (v: unknown) => JSON.stringify(v);

const walletRow = (d: Document): Row => ({
  id: String(d._id),
  user_id: String(d.userId),
  balance_paise: d.balancePaise ?? 0,
  request_holds: json((d.requestHolds ?? []).map((h: Document) => ({ ...h, at: iso(h.at), retryAt: iso(h.retryAt), bookingId: text(h.bookingId) }))),
  energy_markers: json((d.energyMarkers ?? []).map((m: Document) => ({ ...m, at: iso(m.at) }))),
  energy_fences: json(d.energyFences ?? []),
  marker_seq: d.markerSeq ?? 0,
  marker_floor: d.markerFloor ?? 0,
  created_at: d.createdAt ?? d._id.getTimestamp(),
  updated_at: d.updatedAt ?? d.createdAt ?? d._id.getTimestamp(),
});

const lineRow = (d: Document): Row => ({
  id: String(d._id),
  user_id: String(d.userId),
  type: d.type,
  direction: d.direction,
  amount_paise: d.amountPaise,
  balance_after_paise: d.balanceAfterPaise,
  note: d.note ?? "",
  booking_id: text(d.bookingId) ?? null,
  request_key: d.requestKey ?? null,
  created_at: d.createdAt ?? d._id.getTimestamp(),
  updated_at: d.updatedAt ?? d.createdAt ?? d._id.getTimestamp(),
});

const TABLES = [
  { table: "wallets", row: walletRow, jsonColumns: ["request_holds", "energy_markers", "energy_fences"], unique: (r: Row) => r.user_id as string | null },
  { table: "wallet_transactions", row: lineRow, jsonColumns: [], unique: (r: Row) => (r.request_key ? `${r.user_id} ${String(r.type)} ${String(r.request_key)}` : null) },
] as const;

/** Key order and date objects aside, the same values. */
const canonical = (v: unknown): unknown =>
  v instanceof Date
    ? v.toISOString()
    : Array.isArray(v)
      ? v.map(canonical)
      : v && typeof v === "object"
        ? Object.fromEntries(
            Object.entries(v)
              .sort(([a], [b]) => (a < b ? -1 : 1))
              .map(([k, x]) => [k, canonical(x)]),
          )
        : v;

async function run(source: Db, client: pg.PoolClient, apply: boolean, report: ImportReport): Promise<ImportReport> {
  const marker = await client.query("SELECT source FROM wallet_meta WHERE id = $1", [READY_ID]);
  // Once balances are live here they move on, so the source's are no longer the ones to copy.
  if (marker.rows[0]?.source === "import") return { ...report, status: "already_imported" };

  const missing: Row[][] = [];
  for (const spec of TABLES) {
    const theirs = (await source.collection(spec.table).find().toArray()).map(spec.row);
    const ours = (await client.query<Row>(`SELECT * FROM ${spec.table}`)).rows;
    const byId = new Map(ours.map((r) => [r.id, r]));
    const keys = new Set(ours.map(spec.unique).filter(Boolean));
    const count = spec.table === "wallets" ? report.wallets : report.lines;
    count.server = theirs.length;
    const copy: Row[] = [];
    for (const doc of theirs) {
      if (spec.table === "wallets") report.balancePaise += doc.balance_paise as number;
      const here = byId.get(doc.id);
      const key = spec.unique(doc);
      const parsed = { ...doc, ...Object.fromEntries(spec.jsonColumns.map((c) => [c, JSON.parse(doc[c] as string)])) };
      if (here && json(canonical(here)) === json(canonical(parsed))) count.alreadyHere += 1;
      else if (here || (key && keys.has(key))) report.conflicts.push(`${spec.table} ${doc.id}: this database holds a different ${spec.table === "wallets" ? "wallet for that account" : "line"}`);
      else copy.push(doc);
    }
    count.toCopy = copy.length;
    missing.push(copy);
    // A wallet made here that the source does not know would be money from nowhere once both are live.
    const known = new Set(theirs.map((d) => d.id));
    if (theirs.length) for (const d of ours) if (!known.has(d.id)) report.conflicts.push(`${spec.table} ${d.id}: only in this database`);
  }
  if (report.conflicts.length) return { ...report, status: "conflicts" };
  if (!apply) return report;

  for (const [i, spec] of TABLES.entries()) {
    for (const row of missing[i]!) {
      const columns = Object.keys(row);
      await client.query(`INSERT INTO ${spec.table} (${columns.join(", ")}) VALUES (${columns.map((_, n) => `$${n + 1}`).join(", ")})`, Object.values(row));
    }
  }
  // Checked before anyone is served from here.
  const { rows } = await client.query<{ total: number; count: number; lines: number }>(
    "SELECT (SELECT coalesce(sum(balance_paise), 0)::bigint FROM wallets) AS total, (SELECT count(*) FROM wallets) AS count, (SELECT count(*) FROM wallet_transactions) AS lines",
  );
  const sum = rows[0]!;
  if (sum.total !== report.balancePaise || sum.count !== report.wallets.server || sum.lines !== report.lines.server) {
    throw new Error("What is here does not add up to what the source holds. Nothing was copied.");
  }
  await client.query("INSERT INTO wallet_meta (id, source, at) VALUES ($1, 'import', now()) ON CONFLICT (id) DO UPDATE SET source = 'import', at = now()", [READY_ID]);
  return { ...report, status: "done" };
}

export async function importFromServer(database: DatabaseService, source: Db, apply: boolean): Promise<ImportReport> {
  const report: ImportReport = { status: "planned", wallets: { server: 0, alreadyHere: 0, toCopy: 0 }, lines: { server: 0, alreadyHere: 0, toCopy: 0 }, balancePaise: 0, conflicts: [] };
  return await database.transaction((client) => run(source, client, apply, report));
}
