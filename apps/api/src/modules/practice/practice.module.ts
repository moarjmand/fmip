import { Module } from '@nestjs/common';
import { AgentsConsoleModule } from '../agents-console/agents-console.module';
import { FailureCountsModule } from '../failure-counts/failure-counts.module';
import { ForecastModule } from '../forecast/forecast.module';
import { PracticeStore } from './internal/practice-store';
import { PracticeSettings } from './internal/settings';
import { PracticeForecasts } from './practice-forecasts.service';
import { PracticeScheduler } from './practice-scheduler.service';
import { PracticeSettingsController } from './practice-settings.controller';
import { PracticeVerdicts } from './practice-verdicts.service';
import { PracticeController } from './practice.controller';

/**
 * The practice page of the forecast model (T-2498 to T-2512, D-662). Owns the
 * `practice_*` tables with `apps/model/fmip_model/practice`, which makes the
 * editions; nothing outside the two reads them. It changes nothing of the
 * site's own forecasts, which it reads for one line beside a verdict, and no
 * visitor is served anything of it.
 */
@Module({
  imports: [AgentsConsoleModule, FailureCountsModule, ForecastModule],
  controllers: [PracticeController, PracticeSettingsController],
  providers: [
    PracticeStore,
    PracticeSettings,
    PracticeForecasts,
    PracticeVerdicts,
    PracticeScheduler,
  ],
})
export class PracticeModule {}
