const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const NOT_A_URI = "Tests need MONGODB_URI to be a valid mongodb:// URI for a throwaway test database.";

/**
 * mongodb://[user:pass@]host1[:port][,host2[:port]...][/database][?options]
 * Parsed by hand because WHATWG URL rejects the comma-separated host list of a replica set.
 */
const MONGO_URI = /^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]+)(?:\/([^?]*))?/;

/** "127.0.0.1:27018" -> "127.0.0.1", "[::1]:27018" -> "::1". */
const hostName = (hostAndPort: string): string => hostAndPort.replace(/:\d+$/, "").replace(/^\[(.*)\]$/, "$1");

/**
 * Throws unless `uri` points at a throwaway test database: the database name must end in "_test", and every host must be
 * this machine (a remote host is allowed only with `allowRemote`). Integration tests drop their database, so this is
 * what stands between a mistyped MONGODB_URI and real data. The error never repeats the URI, which may hold a password.
 */
export function assertTestDatabase(uri: string | undefined, options: { allowRemote?: boolean } = {}): void {
  const match = MONGO_URI.exec(uri ?? "");
  if (!match) throw new Error(NOT_A_URI);
  const [, hostList = "", rawName = ""] = match;

  const dbName = decodeURIComponent(rawName);
  if (!dbName.endsWith("_test")) {
    throw new Error(`Refusing to run tests: the database name "${dbName || "(none)"}" does not end in _test. Tests drop their database.`);
  }

  const allLocal = hostList.split(",").every((h) => LOCAL_HOSTS.has(hostName(h)));
  if (!options.allowRemote && !allLocal) {
    throw new Error("Refusing to run tests against a remote MongoDB host. Use a local test database, or set ALLOW_REMOTE_TEST_DB=1.");
  }
}
