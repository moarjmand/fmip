import { Module } from '@nestjs/common';
import { FailureCountsModule } from '../failure-counts/failure-counts.module';
import { PredictionsModule } from '../predictions/predictions.module';
import { StandingsModule } from '../standings/standings.module';
import { RobotsStore } from './internal/robots-store';
import { RobotsSchedulerService } from './robots-scheduler.service';
import { RobotsService } from './robots.service';

/**
 * The robots boundary (D-610): fixed rules on our own results and tables, a
 * robot's answer on each match, and nothing of the forecast, the founder's
 * analysis, the consensus or any odds (`internal/rules.spec.ts`).
 */
@Module({
  imports: [PredictionsModule, StandingsModule, FailureCountsModule],
  providers: [RobotsService, RobotsSchedulerService, RobotsStore],
  exports: [RobotsService],
})
export class RobotsModule {}
