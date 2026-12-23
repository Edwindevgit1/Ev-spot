export interface INotificationService {
  /** Other modules call this to tell a person something. Never throws: a failed notice must not fail the action behind it. */
  notify(userId: string, title: string, body: string): Promise<void>;
  /** Hands the notification service every notice that is due. Returns how many it took. */
  deliverPending(limit?: number): Promise<number>;
}
