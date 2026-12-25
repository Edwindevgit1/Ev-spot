/*
 * This service's accounts and cars as mongoose models, for the tests of the services that keep a user directory of their own
 * (booking-service/src/test/directory.ts). They use this service's own copy of mongoose; the test opens the connection.
 */
import "reflect-metadata";
import mongoose from "mongoose";
import { CarSchema, CarSchemaClass } from "../../src/cars/infrastructure/persistence/document/entities/car.schema";
import { UserSchema, UserSchemaClass } from "../../src/users/infrastructure/persistence/document/entities/user.schema";

export const User = mongoose.model(UserSchemaClass.name, UserSchema);
export const Car = mongoose.model(CarSchemaClass.name, CarSchema);
