import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { IncidentController } from './incident.controller';
import { IncidentSwitchesService } from './incident.service';
import { PostgresIncidentStore } from './internal/incident-store';

/**
 * Incident switches without a deploy (T-2016, D-488): owns `incident_switch`
 * and `story_hidden`. Exports only `IncidentSwitchesService`, which the chat
 * and the panels ask before a post; a hidden story is applied in SQL by
 * `story_shown_article()`, so the news module imports nothing from here.
 */
@Module({
  imports: [IdentityModule],
  controllers: [IncidentController],
  providers: [PostgresIncidentStore, IncidentSwitchesService],
  exports: [IncidentSwitchesService],
})
export class IncidentModule {}
