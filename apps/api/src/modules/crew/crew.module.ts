import { Module } from '@nestjs/common';
import { IdentityModule } from '../identity/identity.module';
import { CrewService } from './crew.service';
import { CrewCaller } from './internal/caller';
import { CrewJournalStore } from './internal/journal-store';

/**
 * The crew's boundary (D-658). It knows who its members are and what they did,
 * and reaches everything else as a member does, by asking the site: no other
 * module is imported for what the crew does, and none learns that it exists.
 */
@Module({
  imports: [IdentityModule],
  providers: [CrewService, CrewCaller, CrewJournalStore],
  exports: [CrewService],
})
export class CrewModule {}
