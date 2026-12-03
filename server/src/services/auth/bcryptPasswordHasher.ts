import bcrypt from "bcryptjs";
import type { IPasswordHasher } from "../../interfaces/service/auth/IPasswordHasher.js";

export class BcryptPasswordHasher implements IPasswordHasher {
  private readonly _dummyHash: string;

  /** @param _saltRounds bcrypt cost factor, from config (BCRYPT_SALT_ROUNDS). */
  constructor(private _saltRounds: number) {
    this._dummyHash = bcrypt.hashSync("not-a-real-password", _saltRounds);
  }

  async hash(plain: string): Promise<string> {
    return bcrypt.hash(plain, this._saltRounds);
  }

  async compare(plain: string, hashed?: string): Promise<boolean> {
    const ok = await bcrypt.compare(plain, hashed ?? this._dummyHash);
    return hashed ? ok : false;
  }
}
