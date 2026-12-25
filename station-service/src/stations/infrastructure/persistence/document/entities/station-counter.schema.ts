import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";

/** One document per counter; `station` holds the last station number handed out. */
@Schema({ collection: "counters", versionKey: false })
export class StationCounterSchemaClass {
  @Prop({ type: String, required: true })
  _id: string;

  @Prop({ type: Number, default: 0 })
  seq: number;
}

export const StationCounterSchema = SchemaFactory.createForClass(StationCounterSchemaClass);
