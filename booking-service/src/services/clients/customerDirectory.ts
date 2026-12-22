import type { ICustomer, ICustomerDirectory } from "@/interfaces/core/sources";
import type { IUserServiceClient } from "@/interfaces/service/clients/IUserServiceClient";

/** Customers' names and contact details, asked of the user service. */
export class CustomerDirectory implements ICustomerDirectory {
  constructor(private _users: IUserServiceClient) {}

  async customers(userIds: string[]): Promise<Map<string, ICustomer>> {
    const accounts = await this._users.accounts(userIds);
    return new Map(accounts.map((a) => [a.id, { _id: a.id, name: a.name, email: a.email, ...(a.phone ? { phone: a.phone } : {}) }]));
  }
}
