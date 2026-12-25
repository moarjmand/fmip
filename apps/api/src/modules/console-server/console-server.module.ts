import { Module } from '@nestjs/common';
import { AgentsConsoleModule } from '../agents-console/agents-console.module';
import { FailureCountsModule } from '../failure-counts/failure-counts.module';
import { HealthModule } from '../health/health.module';
import { ServerMetricsModule } from '../server-metrics/server-metrics.module';
import { WatchdogModule } from '../watchdog/watchdog.module';
import { ConsoleServerController } from './console-server.controller';

/**
 * The agents console's server page (T-2274, D-566), apart from the console's
 * own module for the reason `console-model` is: the console's command-line
 * tool imports that one and needs none of this. Owns no table.
 */
@Module({
  imports: [
    AgentsConsoleModule,
    FailureCountsModule,
    HealthModule,
    ServerMetricsModule,
    WatchdogModule,
  ],
  controllers: [ConsoleServerController],
})
export class ConsoleServerModule {}
