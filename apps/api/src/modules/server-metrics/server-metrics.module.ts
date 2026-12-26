import { Module } from '@nestjs/common';
import { FailureCountsModule } from '../failure-counts/failure-counts.module';
import { ServerSampleStore } from './internal/server-sample-store';
import { ServerMetricsService } from './server-metrics.service';

/**
 * What the server uses, a sample a minute (T-2274, D-566). Owns
 * `server_sample`. Imports only the failure counts (the API's answers per
 * minute), so the watchdog can read it without a cycle; its page is
 * `console-server`.
 */
@Module({
  imports: [FailureCountsModule],
  providers: [ServerSampleStore, ServerMetricsService],
  exports: [ServerMetricsService],
})
export class ServerMetricsModule {}
