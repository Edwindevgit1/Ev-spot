/*
 * Brings the plans and owners' subscriptions into this service's PostgreSQL database, ids included, from the MongoDB
 * database that has them: this service's former one, the payment service's, or the server's. It only adds: it never changes
 * or removes anything on either side, and it stops before writing anything if a record here disagrees with the source's. It
 * writes in one transaction.
 */
import type { Db, Document } from "mongodb";
import type pg from "pg";
import type { DatabaseService } from "../database/database.service";
import { READY_ID } from "../subscriptions/domain/subscription-meta";

type Row = Record<string, unknown> & { id: string };

const text = (v: unknown): string | null => (v === undefined || v === null ? null : String(v));
const date = (v: unknown): Date | null => (v ? new Date(v as Date) : null);
const created = (d: Document): Date => d.createdAt ?? d._id.getTimestamp();

const planRow = (d: Document): Row => ({
  id: String(d._id),
  plan_type: d.planType,
  enabled: d.enabled ?? false,
  monthly_amount_paise: d.monthlyAmountPaise ?? null,
  commission_percent: d.commissionPercent ?? null,
  version: d.version ?? 1,
  updated_by: text(d.updatedBy),
  created_at: created(d),
  updated_at: d.updatedAt ?? created(d),
});

const applied = (list: Document[] | undefined) =>
  list ? JSON.stringify(list.map((a) => ({ paymentId: String(a.paymentId), periodStart: date(a.periodStart), periodEnd: date(a.periodEnd), ...(a.at ? { at: date(a.at) } : {}) }))) : null;

const subscriptionRow = (d: Document): Row => ({
  id: String(d._id),
  owner_id: String(d.ownerId),
  plan_type: d.planType,
  status: d.status ?? "pending",
  pricing: JSON.stringify(d.pricing ?? {}),
  payment_status: d.paymentStatus ?? "not_required",
  renewal_status: d.renewalStatus ?? "not_applicable",
  start_date: date(d.startDate),
  expiry_date: date(d.expiryDate),
  agreement_accepted_at: date(d.agreementAcceptedAt),
  agreement_version: d.agreementVersion ?? null,
  cancelled_at: date(d.cancelledAt),
  applied_payments: applied(d.appliedPayments),
  refused_payments: d.refusedPayments ? JSON.stringify(d.refusedPayments.map(String)) : null,
  ended_at: date(d.endedAt),
  ended_reason: d.endedReason ?? null,
  ended_for_payment: text(d.endedForPayment),
  created_at: created(d),
  updated_at: d.updatedAt ?? created(d),
});

const TABLES = [
  { table: "subscription_plans", row: planRow, jsonColumns: [] as string[], unique: (r: Row) => [`plan ${String(r.plan_type)}`] },
  {
    table: "owner_subscriptions",
    row: subscriptionRow,
    jsonColumns: ["pricing", "applied_payments", "refused_payments"],
    unique: (r: Row) => (r.status === "active" || r.status === "pending" ? [`${r.status} ${String(r.owner_id)}`] : []),
  },
];
export const IMPORTED_TABLES = TABLES.map((t) => t.table);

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
const same = (a: unknown, b: unknown) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

export interface CollectionReport {
  name: string;
  source: number;
  alreadyHere: number;
  toCopy: number;
}
export interface ImportReport {
  status: "done" | "already_imported" | "conflicts" | "planned";
  collections: CollectionReport[];
  conflicts: string[];
}

async function run(source: Db, client: pg.PoolClient, apply: boolean): Promise<ImportReport> {
  const report: ImportReport = { status: "planned", collections: [], conflicts: [] };
  // Once plans are live here they move on, so the source's are no longer the ones to copy.
  if ((await client.query("SELECT source FROM subscription_meta WHERE id = $1", [READY_ID])).rows[0]?.source === "import") return { ...report, status: "already_imported" };

  const missing: Row[][] = [];
  for (const spec of TABLES) {
    const theirs = (await source.collection(spec.table).find().toArray()).map(spec.row);
    const ours = (await client.query<Row>(`SELECT * FROM ${spec.table}`)).rows;
    const byId = new Map(ours.map((r) => [r.id, r]));
    const taken = new Set(ours.flatMap(spec.unique));
    const row: CollectionReport = { name: spec.table, source: theirs.length, alreadyHere: 0, toCopy: 0 };
    const copy: Row[] = [];
    for (const doc of theirs) {
      const here = byId.get(doc.id);
      const parsed = { ...doc, ...Object.fromEntries(spec.jsonColumns.map((c) => [c, doc[c] === null ? null : JSON.parse(doc[c] as string)])) };
      if (here && same(here, parsed)) row.alreadyHere += 1;
      else if (here || spec.unique(doc).some((k) => taken.has(k))) report.conflicts.push(`${spec.table} ${doc.id}: this database holds a different one`);
      else copy.push(doc);
    }
    row.toCopy = copy.length;
    missing.push(copy);
    report.collections.push(row);
    // Something made here that the source does not know would be a second history once both are one.
    const known = new Set(theirs.map((d) => d.id));
    for (const d of ours) if (!known.has(d.id)) report.conflicts.push(`${spec.table} ${d.id}: only in this database`);
  }
  if (report.conflicts.length) return { ...report, status: "conflicts" };
  if (!apply) return report;

  for (const [i, spec] of TABLES.entries()) {
    for (const doc of missing[i]!) {
      const columns = Object.keys(doc);
      // A duplicate among the source's own records is refused by the unique indexes, and nothing is copied.
      await client.query(`INSERT INTO ${spec.table} (${columns.join(", ")}) VALUES (${columns.map((_, n) => `$${n + 1}`).join(", ")})`, Object.values(doc));
    }
  }
  // Checked before anyone is served from here.
  for (const row of report.collections) {
    const here = (await client.query<{ n: number }>(`SELECT count(*) AS n FROM ${row.name}`)).rows[0]!.n;
    if (here !== row.source) throw new Error(`What is here does not add up to what the source holds (${row.name}). Nothing was copied.`);
  }
  await client.query("INSERT INTO subscription_meta (id, source, at) VALUES ($1, 'import', now()) ON CONFLICT (id) DO UPDATE SET source = 'import', at = now()", [READY_ID]);
  return { ...report, status: "done" };
}

export const importPlans = (database: DatabaseService, source: Db, apply: boolean): Promise<ImportReport> => database.transaction((client) => run(source, client, apply));
