import mongoose, { type Model, Schema } from "mongoose";

/** One record says the bookings made before this service existed are known to be here (imported, or there were none). */
export const READY_ID = "ready";

export interface IBookingMeta {
  _id: string;
  source: "import" | "fresh";
  at: Date;
}

const schema = new Schema<IBookingMeta>({ _id: { type: String }, source: { type: String, required: true }, at: { type: Date, required: true } }, { collection: "booking_meta", versionKey: false });

export const BookingMeta: Model<IBookingMeta> = (mongoose.models.BookingMeta as Model<IBookingMeta> | undefined) ?? mongoose.model<IBookingMeta>("BookingMeta", schema);
