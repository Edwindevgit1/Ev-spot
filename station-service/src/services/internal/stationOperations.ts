/*
 * What the other services may ask of this one: a fixed list, nothing else. The booking service asks which stations can be
 * booked; the payment service what the admin dashboard shows of stations.
 *
 * Imports are relative: the booking service's tests load this file.
 */
import mongoose from "mongoose";
import type { StationDirectory } from "../directory/stationDirectory";

export type StationOperation = (...args: any[]) => Promise<unknown>;

export function stationOperations(directory: StationDirectory): ReadonlyMap<string, StationOperation> {
  return new Map<string, StationOperation>([
    ["stations.findApprovedById", (stationId) => directory.findApprovedById(String(stationId))],
    ["stations.findApprovedByIds", (ids) => directory.findApprovedByIds((ids as unknown[]).map(String))],
    ["stations.findByOwner", (ownerId) => directory.findByOwner(String(ownerId))],
    ["stations.overview", (limit) => directory.overview(Number(limit))],
  ]);
}

/** Documents (also nested in an answer) as plain objects, with their ids and times kept as they are. */
export function plain(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(plain);
  if (value instanceof mongoose.Document) return plain(value.toObject());
  if (value && typeof value === "object" && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  }
  return value;
}
