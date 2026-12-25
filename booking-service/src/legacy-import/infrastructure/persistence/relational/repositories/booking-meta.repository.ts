import { Injectable } from "@nestjs/common";
import type { Collection } from "../../../../../database/collection";
import { InjectCollection } from "../../../../../database/collections.module";
import { type IBookingMeta, READY_ID } from "../../../../domain/booking-meta";
import { BookingMetaRepository } from "../../booking-meta.repository";
import { bookingMetaEntity } from "../entities/booking-meta.entity";

@Injectable()
export class BookingMetaRelationalRepository implements BookingMetaRepository {
  constructor(@InjectCollection(bookingMetaEntity) private readonly meta: Collection<IBookingMeta>) {}

  async isReady(): Promise<boolean> {
    return !!(await this.meta.exists({ _id: READY_ID }));
  }

  async markReady(source: IBookingMeta["source"]): Promise<void> {
    await this.meta.updateOne({ _id: READY_ID }, { $setOnInsert: { source, at: new Date() } }, { upsert: true });
  }
}
