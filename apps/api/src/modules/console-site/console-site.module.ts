import { Module } from '@nestjs/common';
import { AdminModule } from '../admin/admin.module';
import { AgentsConsoleModule } from '../agents-console/agents-console.module';
import { ChannelPostModule } from '../channel-post/channel-post.module';
import { ConsoleActingModule } from '../console-acting/console-acting.module';
import { DeliveryModule } from '../delivery/delivery.module';
import { HomepageModule } from '../homepage/homepage.module';
import { IdentityModule } from '../identity/identity.module';
import { IncidentModule } from '../incident/incident.module';
import { IntelligenceModule } from '../intelligence/intelligence.module';
import { LocaleHoldsModule } from '../locale-holds/locale-holds.module';
import { SearchModule } from '../search/search.module';
import { ConsoleSiteActionsController } from './console-site-actions.controller';
import { ConsoleSiteOrderController } from './console-site-order.controller';
import { ConsoleSiteController } from './console-site.controller';
import { ConsoleSiteService } from './console-site.service';
import { ConsoleSiteActions } from './internal/site-actions';
import { ConsoleSiteStore } from './internal/site-store';

/**
 * The agents console's page of the site's settings (T-2303, D-590). Owns no
 * table: every setting is read and changed through the public service of the
 * module that owns it, which is why it imports so many; only the last changes
 * are read here, from `audit_log`, as an operator's reads may (D-046).
 */
@Module({
  imports: [
    AgentsConsoleModule,
    ConsoleActingModule,
    AdminModule,
    ChannelPostModule,
    DeliveryModule,
    HomepageModule,
    IdentityModule,
    IncidentModule,
    IntelligenceModule,
    LocaleHoldsModule,
    SearchModule,
  ],
  controllers: [ConsoleSiteController, ConsoleSiteActionsController, ConsoleSiteOrderController],
  providers: [ConsoleSiteStore, ConsoleSiteService, ConsoleSiteActions],
})
export class ConsoleSiteModule {}
