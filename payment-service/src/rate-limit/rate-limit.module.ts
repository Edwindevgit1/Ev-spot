import { Global, Module } from "@nestjs/common";
import { RateLimitService } from "./rate-limit.service";

/** Global, so every controller counts in the same place. */
@Global()
@Module({
  providers: [RateLimitService],
  exports: [RateLimitService],
})
export class RateLimitModule {}
