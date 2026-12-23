/*
 * The unique indexes that keep one price per plan, and one active and one pending subscription per owner. Mongoose builds
 * them in the background and only reports a failure as an event, so they are built and checked before the first request.
 * It never drops an index.
 */
import { PLAN_DATA_MODELS } from "../models/subscription.model";

/** Throws when one cannot be built: the data already holds duplicates, or an index on the same fields differs from it. */
export async function ensurePlanIndexes(): Promise<void> {
  for (const model of PLAN_DATA_MODELS) await model.createIndexes();
}
