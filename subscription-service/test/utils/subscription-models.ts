/*
 * Tests read and damage plan records directly. This gives them the handful of document-style calls they use, over the
 * PostgreSQL rows. Tests only: it reads a whole table and filters in memory.
 */
import { ObjectId } from "bson";
import { database } from "./test-app";
import type { INotificationOutbox } from "../../src/notifications/domain/notification-outbox";
import type { IOwnerSubscription, ISubscriptionPlan } from "../../src/subscriptions/domain/subscription";
import type { ISubscriptionMeta } from "../../src/subscriptions/domain/subscription-meta";
import { newId } from "../../src/utils/object-id";
import { appliedTo, planFrom, subscriptionFrom } from "../../src/subscriptions/infrastructure/persistence/relational/mappers/subscription.mapper";

type Doc = Record<string, any>;
type Filter = Doc;

interface Table {
  name: string;
  from: (row: any) => Doc;
  /** Column to the document field kept in it. */
  columns: Record<string, string>;
  json?: string[];
  defaults: () => Doc;
}

const stamped = () => ({ _id: newId(), createdAt: new Date(), updatedAt: new Date() });
const PLANS: Table = {
  name: "subscription_plans",
  from: planFrom as (row: any) => Doc,
  columns: {
    id: "_id",
    plan_type: "planType",
    enabled: "enabled",
    monthly_amount_paise: "monthlyAmountPaise",
    commission_percent: "commissionPercent",
    version: "version",
    updated_by: "updatedBy",
    created_at: "createdAt",
    updated_at: "updatedAt",
  },
  defaults: () => ({ ...stamped(), enabled: false, version: 1 }),
};
const SUBSCRIPTIONS: Table = {
  name: "owner_subscriptions",
  from: subscriptionFrom as (row: any) => Doc,
  columns: {
    id: "_id",
    owner_id: "ownerId",
    plan_type: "planType",
    status: "status",
    pricing: "pricing",
    payment_status: "paymentStatus",
    renewal_status: "renewalStatus",
    start_date: "startDate",
    expiry_date: "expiryDate",
    agreement_accepted_at: "agreementAcceptedAt",
    agreement_version: "agreementVersion",
    cancelled_at: "cancelledAt",
    applied_payments: "appliedPayments",
    refused_payments: "refusedPayments",
    ended_at: "endedAt",
    ended_reason: "endedReason",
    ended_for_payment: "endedForPayment",
    created_at: "createdAt",
    updated_at: "updatedAt",
  },
  json: ["pricing", "applied_payments", "refused_payments"],
  defaults: () => ({ ...stamped(), status: "pending", renewalStatus: "not_applicable" }),
};
const OUTBOX: Table = {
  name: "notification_outbox",
  from: (r) => ({
    _id: new ObjectId(r.id),
    userId: new ObjectId(r.user_id),
    title: r.title,
    body: r.body,
    createdAt: r.created_at,
    ...(r.delivered_at ? { deliveredAt: r.delivered_at } : {}),
    attempts: r.attempts,
    nextAttemptAt: r.next_attempt_at,
  }),
  columns: { id: "_id", user_id: "userId", title: "title", body: "body", created_at: "createdAt", delivered_at: "deliveredAt", attempts: "attempts", next_attempt_at: "nextAttemptAt" },
  defaults: () => ({ _id: newId(), createdAt: new Date(), attempts: 0, nextAttemptAt: new Date() }),
};
const META: Table = { name: "subscription_meta", from: (r) => ({ _id: r.id, source: r.source, at: r.at }), columns: { id: "_id", source: "source", at: "at" }, defaults: () => ({}) };

const plain = (v: unknown): unknown => (v instanceof ObjectId || (v as any)?._bsontype === "ObjectId" ? String(v) : v instanceof Date ? v.getTime() : v);
const values = (doc: any, path: string[]): unknown[] => {
  if (path.length === 0) return [doc];
  if (Array.isArray(doc)) return /^\d+$/.test(path[0]!) ? values(doc[Number(path[0])], path.slice(1)) : doc.flatMap((d) => values(d, path));
  return doc === undefined || doc === null ? [undefined] : values(doc[path[0]!], path.slice(1));
};
const isOperators = (c: any): boolean => !!c && typeof c === "object" && !(c instanceof RegExp) && !(c instanceof Date) && !c._bsontype && Object.keys(c).some((k) => k.startsWith("$"));

function satisfies(found: unknown[], condition: any): boolean {
  const flat = found.flatMap((v) => (Array.isArray(v) ? v : [v]));
  const equal = (want: any) =>
    want instanceof RegExp ? flat.some((v) => typeof v === "string" && want.test(v)) : want === null ? flat.every((v) => v === undefined || v === null) : flat.some((v) => plain(v) === plain(want));
  if (!isOperators(condition)) return equal(condition);
  return Object.entries(condition as Doc).every(([op, want]) => {
    if (op === "$in") return (want as any[]).some(equal);
    if (op === "$ne") return !equal(want);
    if (op === "$exists") return flat.some((v) => v !== undefined) === !!want;
    if (op === "$regex") return flat.some((v) => typeof v === "string" && new RegExp(want as string).test(v));
    throw new Error(`subscriptionModels: ${op} is not supported`);
  });
}
const matches = (doc: Doc, filter: Filter = {}) => Object.entries(filter).every(([path, c]) => satisfies(values(doc, path.split(".")), c));

/** Applies an update to a document. `$` is the first array element the filter matched, `$[]` every element. */
function apply(doc: Doc, filter: Filter, update: Doc): void {
  const operators = Object.keys(update).every((k) => k.startsWith("$")) ? update : { $set: update };
  for (const [op, fields] of Object.entries(operators)) {
    for (const [path, value] of Object.entries(fields as Doc)) {
      if (op === "$pull") {
        doc[path] = (doc[path] ?? []).filter((e: Doc) => !matches(e, value as Filter));
        continue;
      }
      const walk = (node: any, parts: string[], array: string): void => {
        const [head, ...rest] = parts as [string, ...string[]];
        if (head === "$[]") return void (node as any[]).forEach((e) => walk(e, rest, array));
        if (head === "$") {
          const wanted = Object.entries(filter).filter(([k]) => k.startsWith(`${array}.`));
          const element = (node as any[]).find((e) => wanted.every(([k, c]) => satisfies(values(e, k.slice(array.length + 1).split(".")), c)));
          if (element) walk(element, rest, array);
          return;
        }
        if (rest.length) return void walk((node[head] ??= {}), rest, head);
        if (op === "$set") node[head] = value;
        else if (op === "$inc") node[head] = (node[head] ?? 0) + (value as number);
        else if (op === "$unset") delete node[head];
        else if (op === "$push") {
          const { $each, $slice } = (value as Doc)?.$each ? (value as Doc) : { $each: [value], $slice: undefined };
          node[head] = [...(node[head] ?? []), ...($each as unknown[])];
          if ($slice !== undefined) node[head] = node[head].slice($slice as number);
        } else throw new Error(`subscriptionModels: ${op} is not supported`);
      };
      walk(doc, path.split("."), "");
    }
  }
}

/** `id` is the id as text, as documents offer it. Not a stored field. */
const record =
  (t: Table) =>
  (row: unknown): Doc => {
    const doc = t.from(row);
    return Object.defineProperty(doc, "id", { get: () => String(doc._id), enumerable: false });
  };
const read = async (t: Table): Promise<Doc[]> => (await database().query(`SELECT * FROM ${t.name} ORDER BY id`)).rows.map(record(t));

async function write(t: Table, doc: Doc, insert: boolean, db: { query: (sql: string, v: unknown[]) => Promise<unknown> } = database()): Promise<void> {
  const columns = Object.keys(t.columns);
  const data = columns.map((c) => {
    const v = doc[t.columns[c]!];
    if (c === "applied_payments") return v ? JSON.stringify((v as Parameters<typeof appliedTo>[0][]).map(appliedTo)) : null;
    if (c === "refused_payments") return v ? JSON.stringify((v as unknown[]).map(String)) : null;
    if (t.json?.includes(c)) return JSON.stringify(v ?? {});
    if (v === undefined || v === null) return null;
    return v instanceof Date || typeof v !== "object" ? v : String(v);
  });
  const sql = insert
    ? `INSERT INTO ${t.name} (${columns.join(", ")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(", ")})`
    : `UPDATE ${t.name} SET ${columns.map((c, i) => `${c} = $${i + 1}`).join(", ")} WHERE id = $1`;
  await db.query(sql, data);
}

/** A result that can be awaited as it is, or narrowed first the way the tests write it. */
function query<T>(run: () => Promise<T>) {
  let order: [string, number][] = [];
  const chain = {
    select: (_fields?: unknown) => chain,
    lean: () => chain,
    sort: (by: Record<string, number>) => ((order = Object.entries(by)), chain),
    then: <R1 = T, R2 = never>(ok?: ((v: T) => R1 | PromiseLike<R1>) | null, no?: ((e: unknown) => R2 | PromiseLike<R2>) | null) =>
      run()
        .then((result) => {
          if (Array.isArray(result)) result.sort((a: any, b: any) => order.reduce((c, [k, d]) => c || (plain(a[k])! < plain(b[k])! ? -d : plain(a[k])! > plain(b[k])! ? d : 0), 0));
          return result;
        })
        .then(ok, no),
  };
  return chain;
}

function model<T extends object>(table: Table) {
  type Found = T & { id: string };
  const found = async (filter: Filter = {}) => (await read(table)).filter((d) => matches(d, filter));
  const create = async (input: Doc | Doc[]): Promise<any> => {
    if (Array.isArray(input)) {
      for (const one of input) await create(one);
      return input;
    }
    const doc: Doc = { ...table.defaults(), ...input };
    await write(table, doc, true);
    return (await found({ _id: doc._id }))[0];
  };
  /** Changes matching records while they are locked. */
  const change = (filter: Filter, update: Doc, many: boolean) =>
    database().transaction(async (client) => {
      const rows = (await client.query(`SELECT * FROM ${table.name} ORDER BY id FOR UPDATE`)).rows.map(record(table));
      const all = rows.filter((d) => matches(d, filter));
      const chosen = many ? all : all.slice(0, 1);
      for (const doc of chosen) {
        apply(doc, filter, update);
        await write(table, doc, false, client);
      }
      return { matchedCount: chosen.length, modifiedCount: chosen.length, id: chosen[0]?._id };
    });
  const remove = async (filter: Filter, many: boolean) => {
    const all = await found(filter);
    for (const doc of many ? all : all.slice(0, 1)) await database().query(`DELETE FROM ${table.name} WHERE id = $1`, [String(doc._id)]);
    return { deletedCount: many ? all.length : Math.min(all.length, 1) };
  };
  /** What an upsert makes: the plain values of the filter, then the update. */
  const insertFrom = async (filter: Filter, update: Doc) => {
    const doc: Doc = { ...table.defaults(), ...Object.fromEntries(Object.entries(filter).filter(([, c]) => !isOperators(c))) };
    const insertOnly = update.$setOnInsert as Doc | undefined;
    apply(doc, filter, Object.fromEntries(Object.entries(update).filter(([k]) => k !== "$setOnInsert")));
    return await create({ ...doc, ...insertOnly });
  };
  const calls = {
    find: (filter?: Filter, _projection?: unknown) => query(async () => (await found(filter)) as Found[]),
    findOne: (filter?: Filter, _projection?: unknown) => query(async () => ((await found(filter))[0] ?? null) as Found | null),
    findById: (id: unknown) => query(async () => ((await found({ _id: id }))[0] ?? null) as Found | null),
    exists: async (filter?: Filter) => {
      const doc = (await found(filter))[0];
      return doc ? { _id: doc._id } : null;
    },
    countDocuments: async (filter?: Filter) => (await found(filter)).length,
    create,
    insertOne: create,
    insertMany: create,
    updateOne: async (filter: Filter, update: Doc, options: { upsert?: boolean } = {}) => {
      const result = await change(filter, update, false);
      if (!result.matchedCount && options.upsert) await insertFrom(filter, update);
      return result;
    },
    updateMany: (filter: Filter, update: Doc) => change(filter, update, true),
    findOneAndUpdate: async (filter: Filter, update: Doc, options: { upsert?: boolean } = {}) => {
      const { id } = await change(filter, update, false);
      if (id) return (await found({ _id: id }))[0] ?? null;
      return options.upsert ? await insertFrom(filter, update) : null;
    },
    deleteOne: (filter?: Filter) => remove(filter ?? {}, false),
    deleteMany: (filter?: Filter) => remove(filter ?? {}, true),
  };
  return { ...calls, collection: calls };
}

export const SubscriptionPlan = model<ISubscriptionPlan>(PLANS);
export const OwnerSubscription = model<IOwnerSubscription>(SUBSCRIPTIONS);
export const NotificationOutbox = model<INotificationOutbox>(OUTBOX);
export const SubscriptionMeta = model<ISubscriptionMeta>(META);
