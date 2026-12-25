export interface PublishedNotice {
  /** Stored once per key, however often and whichever way it arrives. */
  key: string;
  userId: string;
  title: string;
  body: string;
  createdAt?: Date;
}

/** Hands notices to a message broker. */
export abstract class NoticePublisher {
  /** True when the broker has the notice on disk, in a queue. False, at once, when it cannot take it now. Never throws. */
  abstract publish(notice: PublishedNotice): Promise<boolean>;
}

/** Without a broker: nothing is taken, so every notice goes the other way. */
export class NoNoticePublisher extends NoticePublisher {
  publish(): Promise<boolean> {
    return Promise.resolve(false);
  }
}
