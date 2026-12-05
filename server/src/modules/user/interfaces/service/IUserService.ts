import type { IUser } from "../../../auth/models/user/user.model.js";
import type { IUpdateProfileRequestDTO } from "../../dtos/user.dto.js";

export interface IUserService {
  getProfile(userId: string): Promise<IUser>;
  updateProfile(userId: string, data: IUpdateProfileRequestDTO): Promise<IUser>;
}
