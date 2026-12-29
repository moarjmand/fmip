import { Module } from '@nestjs/common';
import { FailureCountsModule } from '../failure-counts/failure-counts.module';
import { IdentityModule } from '../identity/identity.module';
import { IntelligenceModule } from '../intelligence/intelligence.module';
import { CrewController } from './crew.controller';
import { CrewDeskService } from './crew-desk.service';
import { CrewSchedulerService } from './crew-scheduler.service';
import { CrewRemovalService } from './crew-removal.service';
import { CrewService } from './crew.service';
import { CrewCaller } from './internal/caller';
import { CrewDeskStore } from './internal/desk-store';
import { CrewJournalStore } from './internal/journal-store';
import { CrewWordsStore } from './internal/words-store';
import { CrewWriter } from './internal/writer';

/**
 * The crew's boundary (D-658). It knows who its members are and what they did,
 * and reaches everything else as a member does, by asking the site: no other
 * module is imported for what the crew does, and none learns that it exists.
 */
@Module({
  imports: [IdentityModule, IntelligenceModule, FailureCountsModule],
  controllers: [CrewController],
  providers: [
    CrewService,
    CrewDeskService,
    CrewDeskStore,
    CrewRemovalService,
    CrewSchedulerService,
    CrewCaller,
    CrewJournalStore,
    CrewWriter,
    CrewWordsStore,
  ],
  exports: [CrewService, CrewDeskService, CrewRemovalService, CrewSchedulerService],
})
export class CrewModule {}
