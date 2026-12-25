/*
 * The stations as mongoose models, and what this service answers about them, for the tests of the booking service, which keep
 * a station directory of their own (booking-service/src/test/directory.ts). They use this service's own copy of mongoose; the
 * test opens the connection.
 */
import "reflect-metadata";
import mongoose from "mongoose";
import type { OwnerStanding } from "../../src/directory/owner-standing";
import { StationDirectoryService } from "../../src/directory/station-directory.service";
import { StationOperationsService } from "../../src/directory/station-operations.service";
import { StationCounterSchema, StationCounterSchemaClass } from "../../src/stations/infrastructure/persistence/document/entities/station-counter.schema";
import { StationSchema, StationSchemaClass } from "../../src/stations/infrastructure/persistence/document/entities/station.schema";
import { StationDocumentRepository } from "../../src/stations/infrastructure/persistence/document/repositories/station.repository";

export const Station = mongoose.model(StationSchemaClass.name, StationSchema);
const StationCounter = mongoose.model(StationCounterSchemaClass.name, StationCounterSchema);

/** The internal operations over those models, with these answers about owners. */
export const stationOperations = (owners: OwnerStanding) => new StationOperationsService(new StationDirectoryService(new StationDocumentRepository(Station, StationCounter), owners));
