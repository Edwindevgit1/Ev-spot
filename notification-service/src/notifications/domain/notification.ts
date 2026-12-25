/** Notifications are removed 24 hours after they are created, whether read or not. MongoDB sweeps them about once a minute. */
export const NOTIFICATION_TTL_SECONDS = 24 * 60 * 60;

/** One notice for one person. */
export class Notification {
  id: string;
  userId: string;
  title: string;
  body: string;
  /**
   * The sender's id for this notice. A notice sent twice (a retry after a lost answer) has the same key, so it is stored
   * once. Absent on none in practice; optional so a sender without one can still be served.
   */
  key?: string;
  /** Set when the person has seen it. Absent means unread. */
  readAt?: Date;
  createdAt: Date;
}
