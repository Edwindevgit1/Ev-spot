/*
 * The customer of a booking or walk-in, for the owner's screens. Accounts belong to the user service, so they are looked up
 * there and kept beside the record (in $locals); `userId` stays the plain id.
 */
import type { IRecord } from "../../../shared/db/documents";
import type { ICustomer, ICustomerDirectory } from "../../../interfaces/core/sources";

export async function withCustomers<T extends IRecord & { userId: { toString(): string } }>(records: T[], directory?: ICustomerDirectory): Promise<T[]> {
  if (!directory || records.length === 0) return records;
  const found = await directory.customers([...new Set(records.map((r) => r.userId.toString()))]);
  for (const record of records) {
    const customer = found.get(record.userId.toString());
    if (customer) record.$locals.customer = customer;
  }
  return records;
}

export const withCustomer = async <T extends IRecord & { userId: { toString(): string } }>(record: T | null, directory?: ICustomerDirectory): Promise<T | null> =>
  record ? (await withCustomers([record], directory))[0]! : null;

export const customerOn = (record: unknown): ICustomer | undefined => (record as { $locals?: { customer?: ICustomer } }).$locals?.customer;
