import { Controller, Get, Module } from '@nestjs/common';
import type { ChannelPostHealth } from '@fmip/contracts';
import { FailureCountsModule } from '../failure-counts/failure-counts.module';
import { FixturesModule } from '../fixtures/fixtures.module';
import { ForecastModule } from '../forecast/forecast.module';
import { LocalisedNamesModule } from '../localised-names/localised-names.module';
import {
  CHANNEL_POST_CONFIG,
  type ChannelPostConfig,
  channelPostConfigFromEnv,
} from './channel-post.port';
import { ChannelPostService } from './channel-post.service';
import { PostgresChannelPostStore } from './internal/channel-post-store';

/**
 * `GET /health/channel` (T-525): whether a channel is configured, whether
 * this instance posts to it, and how the newest day went. `absent` is the
 * normal state of a deployment and is reported as a fact.
 */
@Controller()
export class ChannelPostHealthController {
  constructor(private readonly posts: ChannelPostService) {}

  @Get('health/channel')
  health(): Promise<ChannelPostHealth> {
    return this.posts.health();
  }
}

/**
 * The channel posts (T-525, E52; results and weekly accuracy, T-1430). Reads
 * the scores list, the model's forecasts and their stored evaluations through
 * their public services and nothing else -- no founder's analysis, no
 * consensus (rule 6). The channel is read from the environment
 * once; half a configuration stops the process at boot.
 */
@Module({
  imports: [FixturesModule, ForecastModule, FailureCountsModule, LocalisedNamesModule],
  controllers: [ChannelPostHealthController],
  providers: [
    ChannelPostService,
    PostgresChannelPostStore,
    {
      provide: CHANNEL_POST_CONFIG,
      useFactory: (): ChannelPostConfig => channelPostConfigFromEnv(),
    },
  ],
  exports: [ChannelPostService],
})
export class ChannelPostModule {}
