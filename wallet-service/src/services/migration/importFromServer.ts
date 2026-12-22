/*
 * Brings the wallets and their history from the server's database into this service's, document for document, ids
 * included. It only adds: it never changes or removes anything on either side, and it stops before writing anything if a
 * document here disagrees with the server's. Run it with the new server deployed (which no longer writes wallets).
 */
import mongoose, { type Connection } from "mongoose";
import { READY_ID } from "../../models/walletMeta.model";

const { EJSON } = mongoose.mongo.BSON;
const BATCH = 500;
const COLLECTIONS = ["wallets", "wallet_transactions"] as const;
type Name = (typeof COLLECTIONS)[number];
type Doc = { _id: mongoose.mongo.ObjectId; userId: unknown; balancePaise?: number; type?: string; requestKey?: string };

/** The unique indexes of this service, built before anything is inserted. The same as in models/wallet.model.ts. */
const INDEXES: Record<Name, { key: Record<string, 1 | -1>; unique?: boolean; partialFilterExpression?: object }[]> = {
  wallets: [{ key: { userId: 1 }, unique: true }],
  wallet_transactions: [{ key: { userId: 1, createdAt: -1 } }, { key: { userId: 1, type: 1, requestKey: 1 }, unique: true, partialFilterExpression: { requestKey: { $type: "string" } } }],
};

export interface ImportReport {
  status: "done" | "already_imported" | "conflicts" | "planned";
  wallets: { server: number; alreadyHere: number; toCopy: number };
  lines: { server: number; alreadyHere: number; toCopy: number };
  /** All balances on the server, added up. */
  balancePaise: number;
  conflicts: string[];
}

const same = (a: unknown, b: unknown) => EJSON.stringify(a as object, { relaxed: false }) === EJSON.stringify(b as object, { relaxed: false });
/** What the unique indexes compare, besides the id. */
const uniqueKey = (name: Name, d: Doc): string | null => (name === "wallets" ? String(d.userId) : d.requestKey ? `${String(d.userId)} ${d.type} ${d.requestKey}` : null);

export async function importFromServer(source: Connection, target: Connection, apply: boolean): Promise<ImportReport> {
  const report: ImportReport = { status: "planned", wallets: { server: 0, alreadyHere: 0, toCopy: 0 }, lines: { server: 0, alreadyHere: 0, toCopy: 0 }, balancePaise: 0, conflicts: [] };
  const meta = target.db!.collection<{ _id: string; source: string; at: Date }>("wallet_meta");
  const marker = await meta.findOne({ _id: READY_ID });
  // Once balances are live here they move on, so the server's are no longer the ones to copy.
  if (marker?.source === "import") return { ...report, status: "already_imported" };

  const missing: Record<Name, Doc[]> = { wallets: [], wallet_transactions: [] };
  for (const name of COLLECTIONS) {
    const theirs = (await source.db!.collection(name).find().toArray()) as unknown as Doc[];
    const ours = (await target.db!.collection(name).find().toArray()) as unknown as Doc[];
    const byId = new Map(ours.map((d) => [String(d._id), d]));
    const keys = new Map(ours.flatMap((d) => (uniqueKey(name, d) ? [[uniqueKey(name, d)!, String(d._id)] as const] : [])));
    const count = name === "wallets" ? report.wallets : report.lines;
    count.server = theirs.length;
    for (const doc of theirs) {
      if (name === "wallets") report.balancePaise += doc.balancePaise ?? 0;
      const here = byId.get(String(doc._id));
      const key = uniqueKey(name, doc);
      if (here && same(here, doc)) count.alreadyHere += 1;
      else if (here || (key && keys.has(key))) report.conflicts.push(`${name} ${String(doc._id)}: this database holds a different ${name === "wallets" ? "wallet for that account" : "line"}`);
      else missing[name].push(doc);
    }
    count.toCopy = missing[name].length;
    // A wallet made here that the server does not know would be money from nowhere once both are live.
    const known = new Set(theirs.map((d) => String(d._id)));
    if (theirs.length) for (const d of ours) if (!known.has(String(d._id))) report.conflicts.push(`${name} ${String(d._id)}: only in this database`);
  }
  if (report.conflicts.length) return { ...report, status: "conflicts" };
  if (!apply) return report;

  for (const name of COLLECTIONS) {
    const collection = target.db!.collection(name);
    for (const { key, ...options } of INDEXES[name]) await collection.createIndex(key, options as object);
    for (let i = 0; i < missing[name].length; i += BATCH) await collection.insertMany(missing[name].slice(i, i + BATCH) as never[]);
  }
  // Checked before anyone is served from here.
  const [sum] = await target
    .db!.collection("wallets")
    .aggregate<{ total: number; count: number }>([{ $group: { _id: null, total: { $sum: "$balancePaise" }, count: { $sum: 1 } } }])
    .toArray();
  const lines = await target.db!.collection("wallet_transactions").countDocuments();
  if ((sum?.total ?? 0) !== report.balancePaise || (sum?.count ?? 0) !== report.wallets.server || lines !== report.lines.server) {
    throw new Error("What is here does not add up to what the server holds. Nothing is served from here until it does.");
  }
  await meta.updateOne({ _id: READY_ID }, { $set: { source: "import", at: new Date() } }, { upsert: true });
  return { ...report, status: "done" };
}
