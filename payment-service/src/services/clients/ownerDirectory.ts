import type { Types } from "mongoose";
import type { IOwnerDirectory } from "../../interfaces/service/clients/IOwnerDirectory";
import type { IAccount, IUserServiceClient } from "../../interfaces/service/clients/IUserServiceClient";

const MAX_OWNERS = 500;

export class OwnerDirectory implements IOwnerDirectory {
  constructor(private _users: IUserServiceClient) {}

  async find(userId: string): Promise<IAccount | null> {
    return await this._users.account(userId);
  }

  async list(): Promise<IAccount[]> {
    const owners = await this._users.owners();
    return owners.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, MAX_OWNERS);
  }

  async names(ids: Types.ObjectId[]): Promise<Map<string, { name: string; email: string }>> {
    const accounts = await this._users.accounts(ids.map(String));
    return new Map(accounts.map((a) => [a.id, { name: a.name, email: a.email }]));
  }
}
