import bcrypt from "bcryptjs";
import { env } from "../../config/env.js";
import type { IPasswordHasher } from "../../interfaces/service/auth/IPasswordHasher.js";

export class BcryptPasswordHasher implements IPasswordHasher {
  private readonly _dummyHash = bcrypt.hashSync("not-a-real-password", env.BCRYPT_SALT_ROUNDS);

  async hash(plain: string): Promise<string> {
    return bcrypt.hash(plain, env.BCRYPT_SALT_ROUNDS);
  }

  async compare(plain: string, hashed?: string): Promise<boolean> {
    const ok = await bcrypt.compare(plain, hashed ?? this._dummyHash);
    return hashed ? ok : false;
  }
}
