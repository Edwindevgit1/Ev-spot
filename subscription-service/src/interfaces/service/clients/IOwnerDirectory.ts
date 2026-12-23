import type { ObjectId } from "bson";
import type { IAccount } from "./IUserServiceClient";

/** What the plans need to know about people. The user service owns accounts. */
export interface IOwnerDirectory {
  find(userId: string): Promise<Pick<IAccount, "role" | "ownerStatus" | "blocked"> | null>;
  /** The newest owners first, at most 500. */
  list(): Promise<IAccount[]>;
  names(ids: ObjectId[]): Promise<Map<string, { name: string; email: string }>>;
}
