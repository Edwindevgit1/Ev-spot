import { assertAgentDatabase } from "../shared/config/db.js";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const HOSTS = /^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]+)/;

/** Tests drop their database: it must be the agent's, end in _test, and be on this machine. */
export function assertTestDatabase(uri: string): void {
  const name = assertAgentDatabase(uri);
  if (!name.endsWith("_test")) throw new Error(`Refusing to run tests: the database name "${name}" does not end in _test.`);
  const hosts = (HOSTS.exec(uri)?.[1] ?? "").split(",").map((h) => h.replace(/:\d+$/, "").replace(/^\[(.*)\]$/, "$1"));
  if (!hosts.every((h) => LOCAL_HOSTS.has(h))) throw new Error("Refusing to run tests against a remote MongoDB host.");
}
