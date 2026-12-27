import { Module } from '@nestjs/common';
import { PictureFiles } from '../../pictures/files';
import { PicturesModule } from '../../pictures/pictures.module';
import { AgentsConsoleModule } from '../agents-console/agents-console.module';
import { FailureCountsModule } from '../failure-counts/failure-counts.module';
import { CompetitorPicturesController } from './competitor-pictures.controller';
import { CompetitorPicturesScheduler } from './competitor-pictures-scheduler.service';
import { CompetitorsController } from './competitors.controller';
import { CompetitorReads } from './internal/competitor-reads';
import { CompetitorWrites } from './internal/competitor-writes';
import { CompetitorExpiry } from './internal/expiry';
import {
  COMPETITOR_FOLDER,
  COMPETITOR_PICTURE_FILES,
  competitorDir,
} from './internal/picture-files';

/**
 * The agents console's page of the site's competitors (T-2370 to T-2378,
 * D-620). Owns the `competitor_*` tables and the pictures' own volume. Of the
 * console it takes the session, the audit, the ceilings and the filing of a
 * request; nothing here opens an address of a competitor, by design.
 */
@Module({
  imports: [AgentsConsoleModule, FailureCountsModule, PicturesModule],
  controllers: [CompetitorsController, CompetitorPicturesController],
  providers: [
    CompetitorReads,
    CompetitorWrites,
    CompetitorExpiry,
    CompetitorPicturesScheduler,
    {
      provide: COMPETITOR_PICTURE_FILES,
      useFactory: () => new PictureFiles(competitorDir(), COMPETITOR_FOLDER),
    },
  ],
})
export class CompetitorsModule {}
