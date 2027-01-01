import { Module } from '@nestjs/common';
import { AgentsConsoleModule } from '../agents-console/agents-console.module';
import { PracticeStore } from './internal/practice-store';
import { PracticeController } from './practice.controller';

/**
 * The practice page of the forecast model (T-2498 to T-2512, D-662). Owns the
 * `practice_*` tables with `apps/model/fmip_model/practice`, which makes the
 * editions; nothing outside the two reads them. It changes nothing of the
 * site's own forecasts, and no visitor is served anything of it.
 */
@Module({
  imports: [AgentsConsoleModule],
  controllers: [PracticeController],
  providers: [PracticeStore],
})
export class PracticeModule {}
