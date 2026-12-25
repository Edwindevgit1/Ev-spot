import type { ObjectId } from "bson";

/** What every stored record has, beside its own fields. */
export interface IRecord<Id = ObjectId> {
  _id: Id;
  /** `_id` as text. */
  id: string;
  /** Kept beside the record for one request and never stored. */
  $locals: Record<string, unknown>;
  toObject(): Record<string, unknown>;
}
