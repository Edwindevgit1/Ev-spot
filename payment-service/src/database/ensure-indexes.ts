import type { Connection } from "mongoose";

/**
 * Builds the indexes of these models, for the unique ones that stop money being taken, recorded or counted twice. Mongoose
 * builds them in the background and only reports a failure as an event, so this is done and waited for before the first request.
 * It never drops an index. Throws when one cannot be built: the data already holds duplicates, or an index on the same fields
 * differs from it.
 */
export async function ensureIndexes(connection: Connection, models: { name: string }[]): Promise<void> {
  for (const { name } of models) await connection.model(name).createIndexes();
}
