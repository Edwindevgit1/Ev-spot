import { Injectable, Logger } from "@nestjs/common";
import { NotificationClient } from "../clients/notification/notification.client";
import type { Noticed, User } from "../users/domain/user";
import { UserRepository } from "../users/infrastructure/persistence/user.repository";
import { noticesFor } from "./notices-for";

const BATCH = 100;

const stateOf = (user: User): Noticed => ({ role: user.role, blocked: !!user.blocked, ...(user.ownerStatus ? { ownerStatus: user.ownerStatus } : {}) });

/**
 * Tells people about changes to their account: the transactional outbox, kept on the account itself. Every change adds 1
 * to syncVersion; syncedVersion and `noticed` record the version and state the person was last told of. A notice is sent
 * right after the change is saved, so in the normal case it is there before the admin's request is answered; one the
 * notification service did not take is sent again on a timer. Its key names the account, the news and the version, so a
 * repeat is shown once.
 */
@Injectable()
export class AccountNoticesService {
  private readonly logger = new Logger(AccountNoticesService.name);
  private running = false;

  constructor(
    private readonly userRepository: UserRepository,
    private readonly notificationClient: NotificationClient,
  ) {}

  /** Sends what this version of the account calls for. Never throws: on failure the timer sends it again. */
  async deliver(user: User): Promise<void> {
    try {
      const id = user.id;
      const now = stateOf(user);
      for (const { kind, title, body } of noticesFor(user.noticed, now)) {
        const key = kind === "welcome" ? `a:${id}:welcome` : `a:${id}:${kind}:${user.syncVersion}`;
        if (!(await this.notificationClient.deliver({ key, userId: id, title, body, createdAt: user.updatedAt }))) return;
      }
      await this.userRepository.markNoticed(id, user.syncVersion, now);
    } catch (e) {
      this.logger.error("Could not record an account notice as delivered", e);
    }
  }

  /** One pass over everything not yet told. Returns how many accounts it looked at. */
  async sweep(): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const pending = await this.userRepository.findUnsynced(BATCH);
      for (const user of pending) await this.deliver(user);
      return pending.length;
    } catch (e) {
      this.logger.error("Account notice pass failed", e);
      return 0;
    } finally {
      this.running = false;
    }
  }
}
