import { Injectable } from "@nestjs/common";
import type { IRecord } from "../../utils/types/record.type";
import type { ICustomer } from "./customer";
import { UserClient } from "./user.client";

type OfCustomer = IRecord & { userId: { toString(): string } };

/**
 * Customers' names and contact details, for the owner's screens. Accounts belong to the user service, so they are looked up
 * there and kept beside the record (in $locals, see customerOn); `userId` stays the plain id.
 */
@Injectable()
export class CustomerDirectoryService {
  constructor(private readonly userClient: UserClient) {}

  /** The accounts that exist among these ids, by id. */
  async customers(userIds: string[]): Promise<Map<string, ICustomer>> {
    const accounts = await this.userClient.accounts(userIds);
    return new Map(accounts.map((a) => [a.id, { _id: a.id, name: a.name, email: a.email, ...(a.phone ? { phone: a.phone } : {}) }]));
  }

  async withCustomers<T extends OfCustomer>(records: T[]): Promise<T[]> {
    if (records.length === 0) return records;
    const found = await this.customers([...new Set(records.map((r) => r.userId.toString()))]);
    for (const record of records) {
      const customer = found.get(record.userId.toString());
      if (customer) record.$locals.customer = customer;
    }
    return records;
  }

  async withCustomer<T extends OfCustomer>(record: T | null): Promise<T | null> {
    return record ? (await this.withCustomers([record]))[0]! : null;
  }
}
