import mongoose from "mongoose";
import type { Station } from "../stations/domain/station";
import type { StationsOverview, StationSummary } from "../stations/infrastructure/persistence/station.repository";

const oid = (id: string) => new mongoose.Types.ObjectId(id);

/** A station as the booking and payment services have always received it: as it is stored, its ids as ObjectIds. */
export const toStationRecord = ({ id, ownerId, ...station }: Station) => ({ _id: oid(id), ...station, ownerId: oid(ownerId) });

const summaryRecord = ({ id, ownerId, ...station }: StationSummary) => ({ _id: oid(id), ...station, ownerId: oid(ownerId) });

export const toOverviewRecord = ({ approved, pending, reviewed }: StationsOverview) => ({ approved, pending: pending.map(summaryRecord), reviewed: reviewed.map(summaryRecord) });
