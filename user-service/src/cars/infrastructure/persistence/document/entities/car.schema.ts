import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { type HydratedDocument, Schema as MongooseSchema, type Types } from "mongoose";
import { CONNECTOR_TYPES, type ConnectorType } from "../../../../domain/car";

export type CarSchemaDocument = HydratedDocument<CarSchemaClass>;

@Schema({ collection: "user_cars", timestamps: true })
export class CarSchemaClass {
  _id: Types.ObjectId;

  @Prop({ type: MongooseSchema.Types.ObjectId, required: true, index: true })
  userId: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true, maxlength: 40 })
  nickname: string;

  @Prop({ type: String, trim: true, uppercase: true, maxlength: 20 })
  registrationNumber?: string;

  @Prop({ type: Number, min: 1, max: 300 })
  batteryKwh?: number;

  @Prop({ type: String, enum: CONNECTOR_TYPES, required: true })
  connectorType: ConnectorType;

  createdAt: Date;
  updatedAt: Date;
}

export const CarSchema = SchemaFactory.createForClass(CarSchemaClass);
