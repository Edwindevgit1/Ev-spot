import mongoose from "mongoose";
import { Logger } from "../utils/logger.js";

/** The agent's database. The EV Spot server owns `evspot`; this service owns only this one. */
export const AGENT_DATABASE = "evspot_agent";

/** mongodb://[user:pass@]host1[:port][,host2...][/database][?options]. Parsed by hand: WHATWG URL rejects replica-set host lists. */
const MONGO_URI = /^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]+)(?:\/([^?]*))?/;

/**
 * The database name in a MongoDB URI, checked to be the agent's own: `evspot_agent`, or `evspot_agent_<suffix>` for
 * tests and side-by-side environments (e.g. `evspot_agent_test`). Anything else, including the EV Spot server's
 * `evspot` and a URI with no database name (which would fall back to `test`), is refused. The error never repeats the
 * URI, which may hold a password.
 */
export function assertAgentDatabase(uri: string): string {
  const match = MONGO_URI.exec(uri);
  if (!match) throw new Error("MONGODB_URI is not a valid mongodb:// URI.");
  const name = decodeURIComponent(match[2] ?? "");
  if (name !== AGENT_DATABASE && !name.startsWith(`${AGENT_DATABASE}_`)) {
    throw new Error(`Refusing to use database "${name || "(none)"}". The agent service may only use "${AGENT_DATABASE}" or "${AGENT_DATABASE}_<suffix>".`);
  }
  return name;
}

/** The agent's MongoDB connection. Connects only to the agent's own database. */
export class AgentDatabase {
  constructor(private _uri: string) {}

  async connect(): Promise<void> {
    assertAgentDatabase(this._uri);
    await mongoose.connect(this._uri, { serverSelectionTimeoutMS: 10_000 });
    Logger.info(`MongoDB connected (${mongoose.connection.name})`);
  }

  async disconnect(): Promise<void> {
    await mongoose.disconnect();
  }

  /** True when the connection is open and the server answers a ping. */
  async ping(): Promise<boolean> {
    const db = mongoose.connection.db;
    if (mongoose.connection.readyState !== 1 || !db) return false;
    await db.admin().ping();
    return true;
  }
}
