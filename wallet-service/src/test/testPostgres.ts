/*
 * Throwaway PostgreSQL databases for tests: a local server on port 5433 (TEST_DATABASE_URL says otherwise), and only
 * database names ending in _test, because tests drop them.
 */
import pg from "pg";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export const testDatabaseUrl = (name: string): string => new URL(`/${name}`, process.env.TEST_DATABASE_URL ?? "postgresql://postgres@127.0.0.1:5433").toString();

/** Throws unless `url` is a throwaway database on this machine. The error never repeats the URL, which may hold a password. */
export function assertTestPostgres(url: string | undefined, options: { allowRemote?: boolean } = {}): string {
  let parsed: URL;
  try {
    parsed = new URL(url ?? "");
  } catch {
    throw new Error("Tests need DATABASE_URL to be a postgresql:// URL for a throwaway test database.");
  }
  if (!/^postgres(ql)?:$/.test(parsed.protocol)) throw new Error("Tests need DATABASE_URL to be a postgresql:// URL for a throwaway test database.");
  const name = decodeURIComponent(parsed.pathname.slice(1));
  if (!/^[a-z0-9_]+_test$/.test(name)) throw new Error(`Refusing to run tests: the database name "${name || "(none)"}" does not end in _test. Tests drop their database.`);
  if (!options.allowRemote && !LOCAL_HOSTS.has(parsed.hostname)) throw new Error("Refusing to run tests against a remote PostgreSQL host.");
  return name;
}

async function asAdmin(url: string, sql: (name: string) => string): Promise<void> {
  const name = assertTestPostgres(url, { allowRemote: process.env.ALLOW_REMOTE_TEST_DB === "1" });
  const admin = new URL(url);
  admin.pathname = "/postgres";
  const client = new pg.Client({ connectionString: admin.toString() });
  await client.connect();
  try {
    await client.query(sql(`"${name}"`));
  } finally {
    await client.end();
  }
}

export const dropTestDatabase = (url: string) => asAdmin(url, (name) => `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);

/** An empty database of that name. */
export async function createTestDatabase(url: string): Promise<void> {
  await dropTestDatabase(url);
  await asAdmin(url, (name) => `CREATE DATABASE ${name}`);
}
