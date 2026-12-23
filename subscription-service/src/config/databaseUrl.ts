export const DEFAULT_DATABASE_URL = "postgresql://127.0.0.1:5432/subscription_db";

/** Where this service's database is. On its own, so a script can use it without the rest of the environment. */
export const databaseUrl = (): string => process.env.DATABASE_URL || DEFAULT_DATABASE_URL;
