import { Injectable } from "@nestjs/common";
import { type Account, UserClient } from "../clients/user/user.client";

const MAX_OWNERS = 500;

/** What the plans need to know about people. The user service owns accounts. */
@Injectable()
export class OwnerDirectoryService {
  constructor(private readonly userClient: UserClient) {}

  async find(userId: string): Promise<Account | null> {
    return await this.userClient.account(userId);
  }

  /** The newest owners first, at most 500. */
  async list(): Promise<Account[]> {
    const owners = await this.userClient.owners();
    return owners.sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, MAX_OWNERS);
  }
}
