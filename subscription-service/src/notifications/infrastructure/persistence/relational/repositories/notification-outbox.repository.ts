import { Injectable } from "@nestjs/common";
import { NotificationOutboxRepository } from "../../notification-outbox.repository";
import type { ObjectId } from "bson";
import { DatabaseService } from "../../../../../database/database.service";
import { DELIVERED_KEEP_SECONDS, type INotificationOutbox } from "../../../../domain/notification-outbox";
import { newId, oid } from "../../../../../utils/object-id";

interface Row {
  id: string;
  user_id: string;
  title: string;
  body: string;
  created_at: Date;
  delivered_at: Date | null;
  attempts: number;
  next_attempt_at: Date;
}

const from = (r: Row): INotificationOutbox => ({
  _id: oid(r.id),
  userId: oid(r.user_id),
  title: r.title,
  body: r.body,
  createdAt: r.created_at,
  ...(r.delivered_at ? { deliveredAt: r.delivered_at } : {}),
  attempts: r.attempts,
  nextAttemptAt: r.next_attempt_at,
});

@Injectable()
export class NotificationOutboxRelationalRepository implements NotificationOutboxRepository {
  constructor(private readonly database: DatabaseService) {}

  async create(userId: string, title: string, body: string): Promise<INotificationOutbox> {
    const { rows } = await this.database.query<Row>("INSERT INTO notification_outbox (id, user_id, title, body) VALUES ($1, $2, $3, $4) RETURNING *", [newId(), userId, title.trim(), body.trim()]);
    return from(rows[0]!);
  }

  async due(now: Date, limit: number): Promise<INotificationOutbox[]> {
    const { rows } = await this.database.query<Row>("SELECT * FROM notification_outbox WHERE delivered_at IS NULL AND next_attempt_at <= $1 ORDER BY next_attempt_at LIMIT $2", [now, limit]);
    return rows.map(from);
  }

  async delivered(id: ObjectId): Promise<void> {
    await this.database.query("UPDATE notification_outbox SET delivered_at = now() WHERE id = $1", [String(id)]);
  }

  async failed(id: ObjectId, nextAttemptAt: Date): Promise<void> {
    await this.database.query("UPDATE notification_outbox SET attempts = attempts + 1, next_attempt_at = $2 WHERE id = $1 AND delivered_at IS NULL", [String(id), nextAttemptAt]);
  }

  async prune(): Promise<void> {
    await this.database.query("DELETE FROM notification_outbox WHERE delivered_at < now() - make_interval(secs => $1)", [DELIVERED_KEEP_SECONDS]);
  }
}
