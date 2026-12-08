import { Module } from '@nestjs/common';
import { DeliveryModule } from '../delivery/delivery.module';
import { IdentityModule } from '../identity/identity.module';
import { RateLimitsModule } from '../rate-limits/rate-limits.module';
import { PostgresNotificationsStore } from './internal/notifications-store';
import { NotificationsController } from './notifications.controller';
import {
  type CapClock,
  NOTIFICATIONS_CAP_CLOCK,
  NotificationsService,
  WEB_ORIGIN,
} from './notifications.service';

/**
 * In-product notifications (blueprint 12.2, E27).
 *
 * **It imports nothing**, and that is what makes it safe for every other module
 * to import. A notification is a consequence of something that happened
 * elsewhere, so the boundary that records consequences must not depend on the
 * boundaries that produce them -- the arrows go one way, and a cycle here would
 * be a cycle between almost every module in the product.
 *
 * The cost is that this module knows nothing about what it is describing: it
 * takes ids and kinds, not fixtures and conversations, and the deep link is
 * resolved by whoever reads the inbox (T-272).
 */
@Module({
  // Identity (who is asking), delivery (whether anything can leave the
  // product, T-330) and the rate limits (a push registration's ceiling,
  // T-811), and nothing else about the product. None imports a producer, so
  // importing them here cannot be the cycle this module exists to avoid.
  imports: [IdentityModule, DeliveryModule, RateLimitsModule],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    PostgresNotificationsStore,
    // The database's own hour for the frequency cap; a test pins it (T-2055).
    { provide: NOTIFICATIONS_CAP_CLOCK, useValue: (() => null) satisfies CapClock },
    {
      provide: WEB_ORIGIN,
      useFactory: (): string => {
        const origin = process.env.WEB_BASE_URL ?? 'http://localhost:3000';
        return origin.endsWith('/') ? origin.slice(0, -1) : origin;
      },
    },
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}
