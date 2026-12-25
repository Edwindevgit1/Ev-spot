import { User } from "../../../../domain/user";
import type { UserSchemaClass } from "../entities/user.schema";

export class UserMapper {
  /** Not from a lean read: an account saved before a field existed gets the schema's default for it. */
  static toDomain(raw: UserSchemaClass): User {
    const user = new User();
    user.id = raw._id.toString();
    user.name = raw.name;
    user.email = raw.email;
    user.phone = raw.phone;
    user.role = raw.role;
    user.ownerStatus = raw.ownerStatus;
    user.blocked = !!raw.blocked;
    user.superAdmin = !!raw.superAdmin;
    user.emailVerified = !!raw.emailVerified;
    user.syncVersion = raw.syncVersion;
    user.noticed = raw.noticed ? { role: raw.noticed.role, ownerStatus: raw.noticed.ownerStatus, blocked: raw.noticed.blocked } : null;
    user.createdAt = raw.createdAt;
    user.updatedAt = raw.updatedAt;
    return user;
  }
}
