/*
 * What is checked before the report reads anything: that the database user cannot write, and that there is not more to read
 * than the process has memory for.
 */
import { getHeapStatistics } from "node:v8";
import mongoose from "mongoose";

/** Actions that change data, the schema or who may do what. */
const WRITE_ACTIONS = new Set([
  "anyAction",
  "applyOps",
  "bypassDocumentValidation",
  "collMod",
  "convertToCapped",
  "createCollection",
  "createIndex",
  "createRole",
  "createUser",
  "dropCollection",
  "dropDatabase",
  "dropIndex",
  "dropRole",
  "dropUser",
  "grantRole",
  "insert",
  "remove",
  "renameCollectionSameDB",
  "revokeRole",
  "update",
  "updateRole",
  "updateUser",
]);

export interface Access {
  /** False when the database asked for no user, so it enforces nothing. */
  authenticated: boolean;
  /** The write actions this connection is allowed, sorted. */
  writeActions: string[];
}

/** What the database itself says this connection may do. Asking needs no privilege and changes nothing. */
export async function databaseAccess(connection: mongoose.Connection = mongoose.connection): Promise<Access> {
  const { authInfo } = (await connection.db!.command({ connectionStatus: 1, showPrivileges: true })) as {
    authInfo: { authenticatedUsers: unknown[]; authenticatedUserPrivileges?: { actions: string[] }[] };
  };
  const actions = (authInfo.authenticatedUserPrivileges ?? []).flatMap((p) => p.actions).filter((a) => WRITE_ACTIONS.has(a));
  return { authenticated: authInfo.authenticatedUsers.length > 0, writeActions: [...new Set(actions)].sort() };
}

/*
 * Measured on seeded data: the report needs roughly 1 MB of heap for every 1,000 records. This leaves a third of the heap
 * spare. NODE_OPTIONS=--max-old-space-size raises the limit with the heap.
 */
export const defaultMaxRecords = (): number => Math.floor((getHeapStatistics().heap_size_limit / 1_048_576) * 700);
