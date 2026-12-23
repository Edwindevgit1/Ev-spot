/*
 * Brings what the old server's database still holds for this service over: drivers' cars, and notices it had not yet
 * handed to the notification service. It only inserts cars that are missing, so it can be run again. Nothing in the
 * source is written; a notice keeps its key, so the notification service shows it once however often it is sent.
 */
import type mongoose from "mongoose";
import type { INotificationServiceClient } from "@/interfaces/service/clients/INotificationServiceClient";

type Db = mongoose.mongo.Db;
type Row = mongoose.mongo.BSON.Document;

export interface ImportReport {
  cars: { missing: number; inserted: number };
  notices: { waiting: number; delivered: number };
}

export async function importFromServer(source: Db, target: Db, notifications: INotificationServiceClient, options: { apply: boolean }): Promise<ImportReport> {
  const report: ImportReport = { cars: { missing: 0, inserted: 0 }, notices: { waiting: 0, delivered: 0 } };

  const cars = target.collection<Row>("user_cars");
  for await (const row of source.collection<Row>("user_cars").find({})) {
    if (await cars.findOne({ _id: row._id }, { projection: { _id: 1 } })) continue;
    report.cars.missing++;
    if (!options.apply) continue;
    await cars.insertOne({ ...row });
    report.cars.inserted++;
  }

  for await (const row of source.collection<Row>("notification_outbox").find({ deliveredAt: { $exists: false } })) {
    report.notices.waiting++;
    if (!options.apply) continue;
    const notice = { key: String(row._id), userId: String(row.userId), title: String(row.title), body: String(row.body), createdAt: row.createdAt instanceof Date ? row.createdAt : new Date() };
    if (await notifications.deliver(notice)) report.notices.delivered++;
  }
  return report;
}
