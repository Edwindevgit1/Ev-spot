import type { IUpdateProfileRequestDTO } from "@/dtos/user.dto";
import type { IUser } from "@/models/user/user.model";

export interface IProfileService {
  getProfile(userId: string): Promise<{ user: IUser; hasPassword: boolean }>;
  /** Name and phone only. Owners cannot remove their phone number. */
  updateProfile(userId: string, data: IUpdateProfileRequestDTO): Promise<{ user: IUser; hasPassword: boolean }>;
}
