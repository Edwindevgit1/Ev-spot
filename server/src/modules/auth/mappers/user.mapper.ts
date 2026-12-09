import type { IUserResponseDTO } from "../dtos/auth.dto.js";
import type { IUser } from "../models/user/user.model.js";

/** Controllers never return Mongoose documents. They return DTOs, so no field leaks by accident. */
export const toUserResponseDTO = (user: IUser): IUserResponseDTO => ({
  id: user._id.toString(),
  name: user.name,
  email: user.email,
  ...(user.phone ? { phone: user.phone } : {}),
  role: user.role,
  ...(user.ownerStatus ? { ownerStatus: user.ownerStatus } : {}),
  ...(user.superAdmin ? { superAdmin: true } : {}),
  hasPassword: !user.googleId || !!user.passwordHash,
});
