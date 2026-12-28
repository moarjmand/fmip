import { Module } from '@nestjs/common';
import { FailureCountsModule } from '../failure-counts/failure-counts.module';
import { IdentityModule } from '../identity/identity.module';
import { PredictionsModule } from '../predictions/predictions.module';
import { StandingsModule } from '../standings/standings.module';
import { RobotsDeskStore } from './internal/robots-desk-store';
import { RobotsStore } from './internal/robots-store';
import { RobotsController } from './robots.controller';
import { RobotsDeskService } from './robots-desk.service';
import { RobotsSchedulerService } from './robots-scheduler.service';
import { RobotsService } from './robots.service';

/**
 * The robots boundary (D-610): fixed rules on our own results and tables, a
 * robot's answer on each match, and nothing of the forecast, the founder's
 * analysis, the consensus or any odds (`internal/rules.spec.ts`).
 */
@Module({
  imports: [IdentityModule, PredictionsModule, StandingsModule, FailureCountsModule],
  controllers: [RobotsController],
  providers: [
    RobotsService,
    RobotsSchedulerService,
    RobotsStore,
    RobotsDeskService,
    RobotsDeskStore,
  ],
  exports: [RobotsService, RobotsDeskService],
})
export class RobotsModule {}
