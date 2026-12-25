/** What the other services know about owners. */
export abstract class OwnerStanding {
  /** Never from memory: without an answer it fails, and nothing is booked. */
  abstract isLive(ownerId: string): Promise<boolean>;

  /** For lists and the map. */
  abstract liveOwnerIds(): Promise<string[]>;

  abstract isBlocked(ownerId: string): Promise<boolean>;

  abstract blockedOwnerIds(): Promise<string[]>;
}
