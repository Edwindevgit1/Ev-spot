import type { IUserRepository } from "@/interfaces/repository/IUserRepository";
import type { IServerClient } from "@/interfaces/service/clients/IServerClient";
import { toAccountDTO } from "@/mappers/user.mapper";
import type { IUser } from "@/models/user/user.model";
import { Logger } from "@/utils/logger";

const BATCH = 100;

/**
 * Keeps the server's copy of every account up to date: the transactional outbox, kept on the account itself. A change is
 * sent right after it is saved, so in the normal case the server has it before the admin's request is answered; anything
 * the server did not take is sent again on a timer, newest version first, until it is. The server ignores a version
 * older than the one it has, so a repeat or a late delivery changes nothing.
 */
export class AccountSync {
  private _timer: NodeJS.Timeout | null = null;
  private _running = false;

  constructor(
    private _users: IUserRepository,
    private _server: IServerClient,
  ) {}

  /** Sends this version of the account now. Never throws: on failure the timer sends it again. */
  async deliver(user: IUser): Promise<void> {
    try {
      if (await this._server.syncAccount(toAccountDTO(user), user.syncVersion)) await this._users.markSynced(user._id.toString(), user.syncVersion);
    } catch (e) {
      Logger.error("Could not record an account change as delivered", e);
    }
  }

  /** One pass over everything the server has not taken yet. Returns how many were sent. */
  async sweep(): Promise<number> {
    if (this._running) return 0;
    this._running = true;
    try {
      const pending = await this._users.findUnsynced(BATCH);
      for (const user of pending) await this.deliver(user);
      return pending.length;
    } catch (e) {
      Logger.error("Account sync pass failed", e);
      return 0;
    } finally {
      this._running = false;
    }
  }

  start(intervalMs: number): void {
    if (this._timer || intervalMs <= 0) return;
    this._timer = setInterval(() => void this.sweep(), intervalMs);
    this._timer.unref();
  }

  stop(): void {
    if (this._timer) clearInterval(this._timer);
    this._timer = null;
  }
}
