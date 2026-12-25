import { Credentials } from "../../../../domain/credentials";
import type { CredentialsSchemaClass } from "../entities/credentials.schema";

export class CredentialsMapper {
  static toDomain(raw: CredentialsSchemaClass): Credentials {
    const credentials = new Credentials();
    credentials.id = raw._id.toString();
    credentials.email = raw.email;
    credentials.passwordHash = raw.passwordHash;
    credentials.googleId = raw.googleId;
    credentials.emailVerified = raw.emailVerified;
    return credentials;
  }
}
