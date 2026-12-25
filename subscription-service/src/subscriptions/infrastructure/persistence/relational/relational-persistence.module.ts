import { Module } from "@nestjs/common";
import { SubscriptionMetaRepository } from "../subscription-meta.repository";
import { SubscriptionRecordsRepository } from "../subscription-records.repository";
import { SubscriptionRepository } from "../subscription.repository";
import { SubscriptionMetaRelationalRepository } from "./repositories/subscription-meta.repository";
import { SubscriptionRecordsRelationalRepository } from "./repositories/subscription-records.repository";
import { SubscriptionRelationalRepository } from "./repositories/subscription.repository";

@Module({
  providers: [
    { provide: SubscriptionRepository, useClass: SubscriptionRelationalRepository },
    { provide: SubscriptionMetaRepository, useClass: SubscriptionMetaRelationalRepository },
    { provide: SubscriptionRecordsRepository, useClass: SubscriptionRecordsRelationalRepository },
  ],
  exports: [SubscriptionRepository, SubscriptionMetaRepository, SubscriptionRecordsRepository],
})
export class RelationalSubscriptionPersistenceModule {}
