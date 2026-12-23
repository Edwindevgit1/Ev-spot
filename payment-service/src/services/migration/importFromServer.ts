/*
 * Brings the plans, subscriptions, plan payments, revenue and commissions from the server's database into this service's,
 * document for document, ids included. It only adds: it never changes or removes anything on either side, and it stops
 * before writing anything if a document here disagrees with the server's. Run it with the new server deployed (which no
 * longer writes them).
 */
import mongoose, { type Connection } from "mongoose";
import { READY_ID } from "../../models/paymentMeta.model";
import { PAYMENT_MODELS } from "../../models/subscription.model";

const { EJSON } = mongoose.mongo.BSON;
const BATCH = 500;
type Doc = Record<string, unknown> & { _id: unknown };

/** What the unique indexes compare, besides the id: the same as in models/subscription.model.ts. */
const UNIQUE: Record<string, (d: Doc) => string[]> = {
  subscription_plans: (d) => [`plan ${d.planType}`],
  owner_subscriptions: (d) => (d.status === "active" || d.status === "pending" ? [`${d.status} ${d.ownerId}`] : []),
  subscription_payments: (d) => [`order ${d.providerOrderId}`, ...(d.providerPaymentId ? [`payment ${d.providerPaymentId}`] : [])],
  revenue_entries: (d) => [`payment ${d.paymentId}`],
  commission_transactions: (d) => [`session ${d.bookingId}`],
  gateway_capture_reviews: (d) => [JSON.stringify([d.orderId, d.providerPaymentId, d.reason])],
  gateway_payment_claims: (d) => [`payment ${d.providerPaymentId}`],
};
/** The amounts that must add up to the same on both sides. */
const MONEY: Record<string, string> = { subscription_payments: "amountPaise", revenue_entries: "amountPaise", commission_transactions: "commissionPaise" };

export interface CollectionReport {
  name: string;
  server: number;
  alreadyHere: number;
  toCopy: number;
  /** What its amounts add up to on the server, for the collections that hold money. */
  totalPaise?: number;
}
export interface ImportReport {
  status: "done" | "already_imported" | "conflicts" | "planned";
  collections: CollectionReport[];
  conflicts: string[];
}

const same = (a: unknown, b: unknown) => EJSON.stringify(a as object, { relaxed: false }) === EJSON.stringify(b as object, { relaxed: false });
const read = async (db: Connection, name: string) => (await db.db!.collection(name).find().toArray()) as unknown as Doc[];
const total = (docs: Doc[], field: string) => docs.reduce((n, d) => n + Number(d[field] ?? 0), 0);

export async function importFromServer(source: Connection, target: Connection, apply: boolean): Promise<ImportReport> {
  const report: ImportReport = { status: "planned", collections: [], conflicts: [] };
  const meta = target.db!.collection<{ _id: string; source: string; at: Date }>("payment_meta");
  // Once plans are live here they move on, so the server's are no longer the ones to copy.
  if ((await meta.findOne({ _id: READY_ID }))?.source === "import") return { ...report, status: "already_imported" };

  const missing = new Map<string, Doc[]>();
  for (const { collection } of PAYMENT_MODELS) {
    const { name } = collection;
    const [theirs, ours] = [await read(source, name), await read(target, name)];
    const byId = new Map(ours.map((d) => [String(d._id), d]));
    const taken = new Set(ours.flatMap(UNIQUE[name]!));
    const row: CollectionReport = { name, server: theirs.length, alreadyHere: 0, toCopy: 0, ...(MONEY[name] ? { totalPaise: total(theirs, MONEY[name]) } : {}) };
    const copy: Doc[] = [];
    for (const doc of theirs) {
      const here = byId.get(String(doc._id));
      if (here && same(here, doc)) row.alreadyHere += 1;
      else if (here || UNIQUE[name]!(doc).some((k) => taken.has(k))) report.conflicts.push(`${name} ${String(doc._id)}: this database holds a different one`);
      else copy.push(doc);
    }
    row.toCopy = copy.length;
    missing.set(name, copy);
    report.collections.push(row);
    // Something made here that the server does not know would be a second history once both are one.
    const known = new Set(theirs.map((d) => String(d._id)));
    for (const d of ours) if (!known.has(String(d._id))) report.conflicts.push(`${name} ${String(d._id)}: only in this database`);
  }
  if (report.conflicts.length) return { ...report, status: "conflicts" };
  if (!apply) return report;

  for (const model of PAYMENT_MODELS) {
    const { name } = model.collection;
    // The unique indexes first, so that a duplicate stops the copy instead of arriving here.
    await target.model(model.modelName, model.schema).createIndexes();
    const docs = missing.get(name)!;
    for (let i = 0; i < docs.length; i += BATCH) await target.db!.collection(name).insertMany(docs.slice(i, i + BATCH) as never[]);
  }
  // Checked before anyone is served from here.
  for (const row of report.collections) {
    const here = await read(target, row.name);
    if (here.length !== row.server || (row.totalPaise !== undefined && total(here, MONEY[row.name]!) !== row.totalPaise)) {
      throw new Error(`What is here does not add up to what the server holds (${row.name}). Nothing is served from here until it does.`);
    }
  }
  await meta.updateOne({ _id: READY_ID }, { $set: { source: "import", at: new Date() } }, { upsert: true });
  return { ...report, status: "done" };
}
