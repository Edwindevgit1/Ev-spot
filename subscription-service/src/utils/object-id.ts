import { ObjectId } from "bson";

/* Ids are the 24-character hex ids the other services use, so a record keeps its id wherever it lives. */
export const newId = (): string => new ObjectId().toHexString();
export const oid = (value: string): ObjectId => new ObjectId(value);
