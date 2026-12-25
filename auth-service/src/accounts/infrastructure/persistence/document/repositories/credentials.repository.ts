import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { isValidObjectId, type Model } from "mongoose";
import type { Credentials } from "../../../../domain/credentials";
import type { CredentialsRepository } from "../../credentials.repository";
import { CredentialsSchemaClass } from "../entities/credentials.schema";
import { CredentialsMapper } from "../mappers/credentials.mapper";

const found = (credentials: CredentialsSchemaClass | null): Credentials | null => (credentials ? CredentialsMapper.toDomain(credentials) : null);

@Injectable()
export class CredentialsDocumentRepository implements CredentialsRepository {
  constructor(@InjectModel(CredentialsSchemaClass.name) private readonly credentialsModel: Model<CredentialsSchemaClass>) {}

  async findById(accountId: string): Promise<Credentials | null> {
    if (!isValidObjectId(accountId)) return null;
    return found(await this.credentialsModel.findById(accountId).select("+passwordHash"));
  }

  async findByEmail(email: string): Promise<Credentials | null> {
    return found(await this.credentialsModel.findOne({ email }).select("+passwordHash"));
  }

  async existsByEmail(email: string): Promise<boolean> {
    return (await this.credentialsModel.exists({ email })) !== null;
  }

  async create({ id, ...data }: Credentials): Promise<Credentials> {
    return CredentialsMapper.toDomain(await this.credentialsModel.create({ _id: id, ...data }));
  }

  async linkGoogleId(accountId: string, googleId: string): Promise<void> {
    await this.credentialsModel.updateOne({ _id: accountId }, { $set: { googleId } });
  }

  async updatePassword(accountId: string, passwordHash: string): Promise<void> {
    await this.credentialsModel.updateOne({ _id: accountId }, { $set: { passwordHash } });
  }

  async remove(accountId: string): Promise<void> {
    await this.credentialsModel.deleteOne({ _id: accountId });
  }
}
