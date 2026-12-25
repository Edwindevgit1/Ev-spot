import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import bcrypt from "bcryptjs";
import type { AllConfigType } from "../config/config.type";
import { PasswordHasher } from "./password-hasher";

@Injectable()
export class BcryptPasswordHasher extends PasswordHasher {
  private readonly saltRounds: number;
  private readonly dummyHash: string;

  constructor(configService: ConfigService<AllConfigType>) {
    super();
    this.saltRounds = configService.getOrThrow("auth.bcryptSaltRounds", { infer: true });
    this.dummyHash = bcrypt.hashSync("not-a-real-password", this.saltRounds);
  }

  async hash(plain: string): Promise<string> {
    return await bcrypt.hash(plain, this.saltRounds);
  }

  async compare(plain: string, hashed?: string): Promise<boolean> {
    const ok = await bcrypt.compare(plain, hashed ?? this.dummyHash);
    return hashed ? ok : false;
  }
}
