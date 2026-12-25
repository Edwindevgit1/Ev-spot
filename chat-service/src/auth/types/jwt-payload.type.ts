import type { Role } from "../../roles/roles.enum";

/** What is stored inside the access token. */
export type JwtPayload = {
  userId: string;
  role: Role;
};
