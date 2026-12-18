import type { IUserRepository } from "../../interfaces/repository/IUserRepository.js";
import { type IUser, User } from "../../models/user/user.model.js";
import { BaseRepository } from "../base.repository.js";

// This file only talks to MongoDB. Business rules live in the service layer.
export class UserRepository extends BaseRepository<IUser> implements IUserRepository {
  constructor() {
    super(User);
  }
}
