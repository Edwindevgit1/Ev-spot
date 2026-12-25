import { Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import pg from "pg";
import type { AllConfigType } from "../config/config.type";
import { SCHEMA, SCHEMA_LOCK } from "./schema";

// Money is bigint paise. It stays well inside what a JavaScript number holds exactly.
pg.types.setTypeParser(pg.types.builtins.INT8, Number);

const PING_TIMEOUT_MS = 2_000;

/** This service's PostgreSQL database: one pool for the process, and the tables, made if they are not there. */
@Injectable()
export class DatabaseService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(DatabaseService.name);
  readonly pool: pg.Pool;

  constructor(configService: ConfigService<AllConfigType>) {
    this.pool = new pg.Pool({ connectionString: configService.getOrThrow("database.url", { infer: true }), max: 20, connectionTimeoutMillis: 10_000 });
    // An idle connection that drops must not take the process down.
    this.pool.on("error", (e) => this.logger.error("PostgreSQL connection error", e));
  }

  /** Before the service takes a request: what must happen once rests on the unique indexes. */
  async onModuleInit(): Promise<void> {
    await this.createSchema();
    this.logger.log("PostgreSQL connected");
  }

  async onApplicationShutdown(): Promise<void> {
    if (!this.pool.ended) await this.pool.end();
  }

  query<Row extends pg.QueryResultRow = any>(sql: string, values?: unknown[]): Promise<pg.QueryResult<Row>> {
    return this.pool.query<Row>(sql, values);
  }

  /** Runs `work` on one connection inside a transaction: all of it happens, or none. */
  async transaction<T>(work: (client: pg.PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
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
  async createSchema(): Promise<void> {
    await this.transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [SCHEMA_LOCK]);
      await client.query(SCHEMA);
    });
  }

  /** True when the database answers. */
  async isUp(): Promise<boolean> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("timeout")), PING_TIMEOUT_MS)));
      await Promise.race([this.pool.query("SELECT 1"), late]);
      return true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
}
