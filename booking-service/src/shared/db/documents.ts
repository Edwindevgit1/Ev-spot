/*
 * The booking records, kept in PostgreSQL. Each table holds one document a row: `id` and a jsonb `doc`. This is the small set
 * of queries the services make, written as SQL. What must never happen twice is a unique index, and every change locks the
 * row it changes (FOR UPDATE), so its condition is checked against the latest version and two requests cannot both win.
 */
import { ObjectId } from "bson";
import type pg from "pg";
import { pool, transaction } from "@/config/db";

export type Filter = Record<string, unknown>;
export type Sort = Record<string, 1 | -1>;
export interface Update {
  $set?: Record<string, unknown>;
  $unset?: Record<string, unknown>;
  $inc?: Record<string, number>;
  $push?: Record<string, unknown>;
  /** Sets the field only when this is smaller than what is there, or nothing is. */
  $min?: Record<string, unknown>;
  $setOnInsert?: Record<string, unknown>;
}

/** What every stored record has, beside its own fields. */
export interface IRecord {
  _id: ObjectId;
  /** `_id` as text. */
  id: string;
  /** Kept beside the record for one request and never stored. */
  $locals: Record<string, unknown>;
  toObject(): Record<string, unknown>;
}

export interface UniqueIndex {
  name: string;
  /** The fields that must be unique together. */
  fields: string[];
  /** SQL over `doc`: only rows matching it take part. */
  where?: string;
}

export interface CollectionSpec {
  table: string;
  /** Dotted paths that hold dates, and ids: they are stored as text and read back as what they are. */
  dates: string[];
  ids: string[];
  uniques?: UniqueIndex[];
  /** Plain indexes: a name and the SQL after ON <table>. */
  indexes?: { name: string; sql: string }[];
  /** Field to the values it may hold. */
  enums?: Record<string, readonly string[]>;
  required?: string[];
  defaults?: () => Record<string, unknown>;
  /** createdAt, and unless "created" also updatedAt. */
  timestamps?: boolean | "created";
}

/** What a unique index refused, shaped as the services check it. */
export class DuplicateKeyError extends Error {
  readonly code = 11000;
  constructor(
    readonly index: string,
    readonly keyPattern: Record<string, 1>,
  ) {
    super(`E11000 duplicate key error: ${index}`);
    this.name = "DuplicateKeyError";
  }
}

export const isId = (v: unknown): boolean => (typeof v === "string" ? /^[a-f0-9]{24}$/i.test(v) : (v as { _bsontype?: string } | null)?._bsontype === "ObjectId");

const isPlain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date) && (v as { _bsontype?: string })._bsontype === undefined;

/** A value as it is stored: ids and dates as text, and nothing for what is not set. */
function encode(value: unknown): unknown {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (value instanceof Date) return value.toISOString();
  if ((value as { _bsontype?: string })._bsontype === "ObjectId") return String(value);
  if (Array.isArray(value)) return value.map((v) => encode(v) ?? null);
  if (typeof value === "object") {
    const record = typeof (value as { toObject?: unknown }).toObject === "function" ? (value as IRecord).toObject() : (value as Record<string, unknown>);
    return Object.fromEntries(Object.entries(record).flatMap(([k, v]) => (v === undefined ? [] : [[k, encode(v)]])));
  }
  return value;
}

/** Applies `change` to what is at a dotted path, through any arrays on the way. */
function at(target: unknown, path: string[], change: (v: unknown) => unknown): void {
  if (Array.isArray(target)) return void target.forEach((t) => at(t, path, change));
  if (!isPlain(target)) return;
  const [head, ...rest] = path as [string, ...string[]];
  if (target[head] === undefined || target[head] === null) return;
  if (rest.length === 0) target[head] = change(target[head]);
  else at(target[head], rest, change);
}

const step = (path: string): string[] => {
  if (!/^\w+(\.\w+)*$/.test(path)) throw new Error(`Not a field: ${path}`);
  return path.split(".");
};
const json = (path: string) => `doc #> '{${step(path).join(",")}}'`;
/** As the unique indexes write it, so an equality can use them. */
const text = (path: string) => (step(path).length === 1 ? `(doc ->> '${path}')` : `(doc #>> '{${step(path).join(",")}}')`);

const OPERATORS: Record<string, string> = { $gt: ">", $gte: ">=", $lt: "<", $lte: "<=" };

/** A filter as SQL. `values` collects the parameters. */
function where(filter: Filter, values: unknown[]): string {
  const bind = (v: unknown) => `$${values.push(v)}`;
  const equals = (field: string, value: unknown): string => {
    if (value instanceof RegExp) return `coalesce(${text(field)} ${value.ignoreCase ? "~*" : "~"} ${bind(value.source)}, false)`;
    const v = encode(value) ?? null;
    if (field === "_id") return `id = ${bind(String(v))}`;
    if (v === null) return `coalesce(${json(field)}, 'null') = 'null'`;
    if (typeof v === "string") return `coalesce(${text(field)} = ${bind(v)}, false)`;
    return `coalesce(${json(field)} = ${bind(JSON.stringify(v))}::jsonb, false)`;
  };
  const any = (field: string, list: unknown[]) => (list.length === 0 ? "false" : `(${list.map((v) => equals(field, v)).join(" OR ")})`);
  const operator = (field: string, op: string, value: unknown): string => {
    if (op === "$ne") return `NOT (${equals(field, value)})`;
    if (op === "$in") return any(field, value as unknown[]);
    if (op === "$nin") return `NOT ${any(field, value as unknown[])}`;
    if (op === "$exists") return field === "_id" ? String(!!value) : `${json(field)} IS ${value ? "NOT " : ""}NULL`;
    if (op === "$type" && value === "string") return `coalesce(jsonb_typeof(${json(field)}) = 'string', false)`;
    const sql = OPERATORS[op];
    if (!sql) throw new Error(`Unknown operator: ${op}`);
    if (field === "_id") return `id ${sql} ${bind(String(encode(value)))}`;
    const v = encode(value);
    // Text (dates and ids among it) is compared as the indexes hold it.
    if (typeof v === "string") return `coalesce(jsonb_typeof(${json(field)}) = 'string' AND ${text(field)} ${sql} ${bind(v)}, false)`;
    const p = bind(JSON.stringify(v));
    return `coalesce(jsonb_typeof(${json(field)}) = jsonb_typeof(${p}::jsonb) AND ${json(field)} ${sql} ${p}::jsonb, false)`;
  };

  const parts = Object.entries(filter).map(([field, cond]) => {
    if (field === "$or" || field === "$and") return `(${(cond as Filter[]).map((f) => where(f, values)).join(field === "$or" ? " OR " : " AND ")})`;
    if (isPlain(cond) && Object.keys(cond).some((k) => k.startsWith("$")))
      return Object.entries(cond)
        .map(([op, v]) => operator(field, op, v))
        .join(" AND ");
    return equals(field, cond);
  });
  return parts.length ? `(${parts.join(" AND ")})` : "true";
}

/* As MongoDB sorts them: a missing field comes first going up, and last going down. */
const orderBy = (sort?: Sort): string =>
  sort && Object.keys(sort).length
    ? ` ORDER BY ${Object.entries(sort)
        .map(([f, d]) => `${f === "_id" ? "id" : json(f)} ${d === 1 ? "ASC NULLS FIRST" : "DESC NULLS LAST"}`)
        .join(", ")}`
    : "";

function setAt(doc: Record<string, unknown>, path: string, value: unknown): void {
  const parts = step(path);
  let target = doc;
  for (const part of parts.slice(0, -1)) {
    if (!isPlain(target[part])) target[part] = {};
    target = target[part] as Record<string, unknown>;
  }
  target[parts.at(-1)!] = value;
}

const getAt = (doc: Record<string, unknown>, path: string): unknown => step(path).reduce<unknown>((v, k) => (isPlain(v) ? v[k] : undefined), doc);

function unsetAt(doc: Record<string, unknown>, path: string): void {
  const parts = step(path);
  const parent = parts.length === 1 ? doc : getAt(doc, parts.slice(0, -1).join("."));
  if (isPlain(parent)) delete parent[parts.at(-1)!];
}

function apply(doc: Record<string, unknown>, change: Update | Record<string, unknown>): void {
  // Fields given plainly are set, as with $set.
  const update: Update = Object.keys(change).some((k) => k.startsWith("$")) ? (change as Update) : { $set: change as Record<string, unknown> };
  for (const [path, value] of Object.entries(update.$set ?? {})) if (value !== undefined) setAt(doc, path, encode(value));
  for (const path of Object.keys(update.$unset ?? {})) unsetAt(doc, path);
  for (const [path, by] of Object.entries(update.$inc ?? {})) setAt(doc, path, ((getAt(doc, path) as number | undefined) ?? 0) + by);
  for (const [path, value] of Object.entries(update.$min ?? {})) {
    const stored = getAt(doc, path) as string | number | null | undefined;
    const next = encode(value) as string | number;
    if (stored === undefined || stored === null || next < stored) setAt(doc, path, next);
  }
  for (const [path, value] of Object.entries(update.$push ?? {})) setAt(doc, path, [...((getAt(doc, path) as unknown[] | undefined) ?? []), encode(value)]);
}

/** A query that runs when it is awaited, so it can still be sorted and limited. */
export class Query<R> implements PromiseLike<R> {
  private _sort?: Sort;
  private _limit?: number;
  constructor(private _run: (sort: Sort | undefined, limit: number | undefined) => Promise<R>) {}
  sort(sort: Sort): this {
    this._sort = sort;
    return this;
  }
  limit(n: number): this {
    this._limit = n;
    return this;
  }
  /** Records are plain objects already. */
  lean<T = R>(): Query<T> {
    return this as unknown as Query<T>;
  }
  toArray(): Promise<R> {
    return this._run(this._sort, this._limit);
  }
  then<A = R, B = never>(done?: ((value: R) => A | PromiseLike<A>) | null, failed?: ((reason: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
    return this.toArray().then(done, failed);
  }
}

interface Row {
  id: string;
  doc: Record<string, unknown>;
}

export class Collection<T extends IRecord> {
  constructor(readonly spec: CollectionSpec) {}

  /** The table and its indexes. Run at startup. */
  get schema(): string {
    const { table, uniques = [], indexes = [], enums = {} } = this.spec;
    const checks = Object.entries(enums).map(([f, values]) => `, CONSTRAINT ${table}_${f.replace(/\W/g, "_")}_values CHECK (${text(f)} IN (${values.map((v) => `'${v}'`).join(",")}))`);
    return [
      `CREATE TABLE IF NOT EXISTS ${table} (id text COLLATE "C" PRIMARY KEY, doc jsonb NOT NULL${checks.join("")});`,
      // A field that is missing counts as a value, so two records without it still collide.
      ...uniques.map((u) => `CREATE UNIQUE INDEX IF NOT EXISTS ${u.name} ON ${table} (${u.fields.map(text).join(", ")}) NULLS NOT DISTINCT${u.where ? ` WHERE ${u.where}` : ""};`),
      ...indexes.map((i) => `CREATE INDEX IF NOT EXISTS ${i.name} ON ${table} ${i.sql};`),
    ].join("\n");
  }

  private record(row: Row, only?: Filter): T {
    const projected = !!only && Object.keys(only).length > 0;
    let doc = structuredClone(row.doc);
    for (const path of this.spec.dates) at(doc, step(path), (v) => new Date(v as string));
    for (const path of this.spec.ids) at(doc, step(path), (v) => new ObjectId(v as string));
    if (projected) {
      const picked: Record<string, unknown> = {};
      for (const path of Object.keys(only)) {
        const value = getAt(doc, path);
        if (value !== undefined) setAt(picked, path, value);
      }
      doc = picked;
    } else doc = { ...this.spec.defaults?.(), ...doc };
    const record = { _id: isId(row.id) ? new ObjectId(row.id) : row.id, ...doc } as unknown as Record<string, unknown>;
    Object.defineProperties(record, {
      id: { value: row.id },
      $locals: { value: {} },
      toObject: { value: () => ({ ...record }) },
    });
    return record as unknown as T;
  }

  private async rows(client: pg.Pool | pg.PoolClient, filter: Filter, sort?: Sort, limit?: number, lock = ""): Promise<Row[]> {
    const values: unknown[] = [];
    const sql = `SELECT id, doc FROM ${this.spec.table} WHERE ${where(filter, values)}${orderBy(sort)}${limit === undefined ? "" : ` LIMIT ${Math.trunc(limit)}`}${lock}`;
    return (await client.query<Row>(sql, values)).rows;
  }

  private refused(e: unknown): unknown {
    const constraint = (e as { code?: string; constraint?: string }).code === "23505" ? (e as { constraint?: string }).constraint : undefined;
    if (!constraint) return e;
    const fields = this.spec.uniques?.find((u) => u.name === constraint)?.fields ?? ["_id"];
    return new DuplicateKeyError(constraint, Object.fromEntries(fields.map((f) => [f, 1])));
  }

  private async write(sql: string, values: unknown[], client: pg.Pool | pg.PoolClient = pool()): Promise<number> {
    try {
      return (await client.query(sql, values)).rowCount ?? 0;
    } catch (e) {
      throw this.refused(e);
    }
  }

  find(filter: Filter = {}, only?: Filter): Query<T[]> {
    return new Query(async (sort, limit) => (await this.rows(pool(), filter, sort, limit)).map((r) => this.record(r, only)));
  }

  findOne(filter: Filter = {}, only?: Filter): Query<T | null> {
    return new Query(async (sort) => {
      const [row] = await this.rows(pool(), filter, sort, 1);
      return row ? this.record(row, only) : null;
    });
  }

  findById(id: unknown): Query<T | null> {
    return this.findOne({ _id: id });
  }

  async exists(filter: Filter): Promise<{ _id: ObjectId | string } | null> {
    const [row] = await this.rows(pool(), filter, undefined, 1);
    return row ? { _id: isId(row.id) ? new ObjectId(row.id) : row.id } : null;
  }

  async countDocuments(filter: Filter = {}): Promise<number> {
    const values: unknown[] = [];
    return Number((await pool().query<{ n: string }>(`SELECT count(*) AS n FROM ${this.spec.table} WHERE ${where(filter, values)}`, values)).rows[0]!.n);
  }

  /** Stores a record exactly as given: no defaults and no checks of this service's own. */
  async insertOne(data: object): Promise<{ insertedId: ObjectId }> {
    const { _id, ...doc } = data as Record<string, unknown>;
    const id = _id ? String(_id) : new ObjectId().toHexString();
    await this.write(`INSERT INTO ${this.spec.table} (id, doc) VALUES ($1, $2)`, [id, JSON.stringify(encode(doc))]);
    return { insertedId: new ObjectId(id) };
  }

  async insertMany(rows: object[]): Promise<void> {
    for (const row of rows) await this.insertOne(row);
  }

  async create(data: object): Promise<T> {
    const now = new Date();
    const doc: Record<string, unknown> = { ...this.spec.defaults?.(), ...(Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)) as object) };
    if (this.spec.timestamps) doc.createdAt ??= now;
    if (this.spec.timestamps === true) doc.updatedAt ??= now;
    for (const field of this.spec.required ?? []) if (getAt(doc, field) === undefined || getAt(doc, field) === null) throw new Error(`${this.spec.table}: ${field} is required`);
    const { insertedId } = await this.insertOne(doc);
    return (await this.findById(insertedId))!;
  }

  /** Changes the rows that match, each while it is locked. Returns them as they were and as they are. */
  private async change(filter: Filter, given: Update | Record<string, unknown>, options: { sort?: Sort; limit?: number; upsert?: boolean } = {}): Promise<{ before?: Row; after: Row }[]> {
    const update: Update = Object.keys(given).some((k) => k.startsWith("$")) ? (given as Update) : { $set: given as Record<string, unknown> };
    for (let attempt = 0; ; attempt++) {
      try {
        return await transaction(async (client) => {
          const found = await this.rows(client, filter, options.sort, options.limit, " FOR UPDATE");
          const changed: { before?: Row; after: Row }[] = [];
          for (const row of found) {
            const doc = structuredClone(row.doc);
            apply(doc, update);
            if (this.spec.timestamps === true && update.$set?.updatedAt === undefined) doc.updatedAt = new Date().toISOString();
            await this.write(`UPDATE ${this.spec.table} SET doc = $2 WHERE id = $1`, [row.id, JSON.stringify(doc)], client);
            changed.push({ before: row, after: { id: row.id, doc } });
          }
          if (changed.length === 0 && options.upsert) {
            // What the filter says plainly, then what is set, only on insert.
            const doc: Record<string, unknown> = {};
            for (const [f, v] of Object.entries(filter)) if (!f.startsWith("$") && f !== "_id" && !(isPlain(v) && Object.keys(v).some((k) => k.startsWith("$")))) setAt(doc, f, encode(v));
            apply(doc, { ...update, $set: { ...update.$setOnInsert, ...update.$set } });
            const id = isId(filter._id) || typeof filter._id === "string" ? String(filter._id) : new ObjectId().toHexString();
            await this.write(`INSERT INTO ${this.spec.table} (id, doc) VALUES ($1, $2)`, [id, JSON.stringify(doc)], client);
            changed.push({ after: { id, doc } });
          }
          return changed;
        });
      } catch (e) {
        // Another request inserted the same record first: change that one.
        if (!options.upsert || attempt > 0 || !(e instanceof DuplicateKeyError)) throw e;
      }
    }
  }

  async updateOne(filter: Filter, update: Update | Record<string, unknown>, options: { upsert?: boolean } = {}): Promise<{ matchedCount: number; modifiedCount: number; upsertedCount: number }> {
    const [change] = await this.change(filter, update, { limit: 1, upsert: options.upsert });
    const matched = change?.before ? 1 : 0;
    return { matchedCount: matched, modifiedCount: matched, upsertedCount: change && !change.before ? 1 : 0 };
  }

  async updateMany(filter: Filter, update: Update | Record<string, unknown>): Promise<{ matchedCount: number; modifiedCount: number }> {
    const changed = await this.change(filter, update);
    return { matchedCount: changed.length, modifiedCount: changed.length };
  }

  findOneAndUpdate(filter: Filter, update: Update | Record<string, unknown>, options: { sort?: Sort; returnDocument?: "before" | "after"; upsert?: boolean } = {}): Query<T | null> {
    return new Query(async () => {
      const [change] = await this.change(filter, update, { sort: options.sort, limit: 1, upsert: options.upsert });
      const row = options.returnDocument === "after" ? change?.after : change?.before;
      return row ? this.record(row) : null;
    });
  }

  async deleteOne(filter: Filter): Promise<{ deletedCount: number }> {
    const values: unknown[] = [];
    const table = this.spec.table;
    return { deletedCount: await this.write(`DELETE FROM ${table} WHERE id = (SELECT id FROM ${table} WHERE ${where(filter, values)} LIMIT 1 FOR UPDATE)`, values) };
  }

  async deleteMany(filter: Filter = {}): Promise<{ deletedCount: number }> {
    const values: unknown[] = [];
    return { deletedCount: await this.write(`DELETE FROM ${this.spec.table} WHERE ${where(filter, values)}`, values) };
  }

  /** The names of the indexes the database has on this table. */
  async indexNames(): Promise<string[]> {
    return (await pool().query<{ indexname: string }>("SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND tablename = $1", [this.spec.table])).rows.map((r) => r.indexname);
  }

  /** For code that wants the stored records themselves. */
  get collection(): this {
    return this;
  }
}
