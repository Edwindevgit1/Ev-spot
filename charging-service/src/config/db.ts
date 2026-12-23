/*
 * This service's PostgreSQL database: one pool for the process, and the tables, made if they are not there.
 */
import pg from "pg";
import { Logger } from "@/utils/logger";
import { databaseUrl } from "./databaseUrl";
import { SCHEMA } from "./schema";

// Money is bigint paise. It stays well inside what a JavaScript number holds exactly.
pg.types.setTypeParser(pg.types.builtins.INT8, Number);

const holder = globalThis as typeof globalThis & { __evspotChargingPool?: pg.Pool };

/** Made on first use and kept on globalThis: Next.js may load this file once per route. */
export function pool(): pg.Pool {
  if (!holder.__evspotChargingPool) {
    const created = new pg.Pool({ connectionString: databaseUrl(), max: 20, connectionTimeoutMillis: 10_000 });
    // An idle connection that drops must not take the process down.
    created.on("error", (e) => Logger.error("PostgreSQL connection error", e));
    holder.__evspotChargingPool = created;
  }
  return holder.__evspotChargingPool;
}

/** Runs `work` on one connection inside a transaction: all of it happens, or none. */
export async function transaction<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool().connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (e) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}

/** Safe to run again, and from several copies starting at once (they take turns). */
export async function createSchema(): Promise<void> {
  await transaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('evspot-charging-schema'))");
    await client.query(SCHEMA);
  });
}

export async function closePool(): Promise<void> {
  const open = holder.__evspotChargingPool;
  holder.__evspotChargingPool = undefined;
  await open?.end();
}

export default class ConnectDB {
  public async connect(): Promise<void> {
    await createSchema();
    Logger.info("PostgreSQL connected");
  }

  public async disconnect(): Promise<void> {
    await closePool();
  }

  /** True when the database answers. Used by GET /ready. */
  public async ping(): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("timeout")), 2_000)));
      await Promise.race([pool().query("SELECT 1"), late]);
      return true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
}
