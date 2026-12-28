import { Controller, Get, Logger, Module } from '@nestjs/common';
import type { ScoresFilters, SocialPublishingHealth } from '@fmip/contracts';
import { SOCIAL_TIME_ZONE } from '@fmip/contracts/console';
import { AgentsConsoleModule } from '../agents-console/agents-console.module';
import { FailureCountsModule } from '../failure-counts/failure-counts.module';
import { CatalogModule } from '../catalog/catalog.module';
import { FixturesModule } from '../fixtures/fixtures.module';
import { FixturesService } from '../fixtures/fixtures.service';
import { ForecastModule } from '../forecast/forecast.module';
import { IngestionModule } from '../ingestion/ingestion.module';
import { NewsModule } from '../news/news.module';
import { BufferClient } from './internal/buffer-client';
import { BufferInsights } from './internal/buffer-insights';
import { BufferPublisher } from './internal/buffer-publisher';
import { BullmqVideoRenderer, bullmqRenderQueue } from './internal/bullmq-video-renderer';
import { type SecretBox, SOCIAL_SECRET_BOX, secretBoxFromEnv } from './internal/secret-box';
import { PostgresSocialPostStore } from './internal/social-post-store';
import { PostgresSocialVideoStore } from './internal/social-video-store';
import { IntelligenceModule } from '../intelligence/intelligence.module';
import { LocalisedNamesModule } from '../localised-names/localised-names.module';
import { PostgresSocialGenerationStore } from './internal/social-generation-store';
import { PostgresSocialDayStore } from './internal/social-day-store';
import { PostgresSocialUsageStore } from './internal/social-usage-store';
import { londonDay } from './internal/social-rules';
import { SocialConsoleController } from './social-console.controller';
import { SocialLedger } from './social-ledger.service';
import { SocialPublishingScheduler } from './social-publishing-scheduler.service';
import {
  SOCIAL_OPTIONS,
  SocialPublishingService,
  type SocialOptions,
  socialOptionsFromEnv,
} from './social-publishing.service';
import { SOCIAL_INSIGHTS_SOURCE, type SocialInsightsSource } from './social-insights-source.port';
import { SOCIAL_PUBLISHER, type SocialPublisher } from './social-publisher.port';
import {
  SOCIAL_VIDEO_DIR,
  SocialVideoController,
  SocialVideoFiles,
  socialVideoDirFromEnv,
} from './social-video.controller';
import {
  DisabledVideoRenderer,
  VIDEO_RENDERER,
  type VideoRenderer,
  socialVideoOn,
} from './video-renderer.port';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The matches in play now, as the scores list's own live filter counts them
 * (T-1933): yesterday's London day too, for a match that kicked off before
 * midnight. The renderer treats a failed read as a match in play.
 */
export function matchesInPlay(fixtures: FixturesService): () => Promise<number> {
  return async () => {
    const now = new Date();
    const filters: ScoresFilters = {
      from: londonDay(new Date(now.getTime() - DAY_MS)),
      to: londonDay(now),
      timezone: SOCIAL_TIME_ZONE,
      live: true,
      favourites: false,
      country_id: null,
      competition_id: null,
      stage_id: null,
      gender: null,
      age: null,
    };
    const { response } = await fixtures.rankedScores(filters);
    return response.groups.reduce(
      (count, group) => count + group.fixtures.filter((card) => card.status === 'live').length,
      0,
    );
  };
}

/**
 * The renderer behind the port (T-1933, D-454 point 4). Off unless
 * `SOCIAL_VIDEO=on`, and then only on the instance that runs the jobs
 * (`INGESTION_SCHEDULE=on`) with Redis: anywhere else nothing is enqueued and
 * no queue is opened, and the card posts go on as before.
 */
export function videoRendererFromEnv(
  fixtures: FixturesService,
  env: NodeJS.ProcessEnv = process.env,
): VideoRenderer {
  if (!socialVideoOn(env)) return new DisabledVideoRenderer();
  const log = new Logger('SocialPublishing');
  if (!SocialPublishingScheduler.scheduleOn(env)) {
    return new DisabledVideoRenderer('this instance does not run the jobs');
  }
  const url = env.REDIS_URL;
  if (url === undefined || url === '') {
    log.error('SOCIAL_VIDEO is on but REDIS_URL is not set; no clip is rendered', {
      event: 'social.video_misconfigured',
    });
    return new DisabledVideoRenderer('REDIS_URL is not set');
  }
  log.log('social videos on', { event: 'social.video_on' });
  return new BullmqVideoRenderer(bullmqRenderQueue(url), matchesInPlay(fixtures));
}

/**
 * `GET /health/social` (T-1837): whether a key is set (never the key),
 * whether publishing is stopped, whether this instance runs the job, any
 * pause the provider asked for, and the last publication per network.
 */
@Controller()
export class SocialPublishingHealthController {
  constructor(private readonly scheduler: SocialPublishingScheduler) {}

  @Get('health/social')
  health(): Promise<SocialPublishingHealth> {
    return this.scheduler.health();
  }
}

/**
 * Posts to X and Instagram (T-1838, T-1837, D-427; not `social/`, the
 * friends graph). Owns `social_post`, `social_automation`, `social_switch`,
 * `social_credential` and a network's day (`social_daily_limit`,
 * `social_day_match`, `social_network_state`, T-2276). Reads the scores list, the model's forecasts and
 * their stored evaluations, and the news headlines through their public
 * services only -- no founder's analysis, no consensus (rule 6) -- with when
 * the fixtures list was last read in full (`IngestRunsService.lastGlobalRead`,
 * the forecast's freshness), and writes its console actions' audit rows
 * through the agents console's exported writer. Publishes through the
 * `SocialPublisher` port, Buffer behind it, on its own job
 * (`SocialPublishingScheduler`), and exports for `social-insights` what
 * became of the posts (`SocialLedger`, T-2331) and how they were received
 * (`SOCIAL_INSIGHTS_SOURCE`, T-2330); the console tab (T-1836) builds on
 * `SocialPublishingService` (`social-console.controller.ts`, behind the console's
 * session); the card's read is `social-card.module.ts`.
 * Clips are rendered through the `VideoRenderer` port (T-1933, D-454), the
 * queue to the `renderer` container behind it, off unless `SOCIAL_VIDEO=on`.
 */
@Module({
  imports: [
    FixturesModule,
    ForecastModule,
    NewsModule,
    AgentsConsoleModule,
    IngestionModule,
    FailureCountsModule,
    CatalogModule,
    IntelligenceModule,
    LocalisedNamesModule,
  ],
  controllers: [SocialPublishingHealthController, SocialConsoleController, SocialVideoController],
  providers: [
    PostgresSocialPostStore,
    PostgresSocialVideoStore,
    PostgresSocialGenerationStore,
    PostgresSocialUsageStore,
    PostgresSocialDayStore,
    SocialVideoFiles,
    { provide: SOCIAL_VIDEO_DIR, useFactory: (): string => socialVideoDirFromEnv() },
    SocialPublishingService,
    SocialPublishingScheduler,
    SocialLedger,
    { provide: SOCIAL_OPTIONS, useFactory: (): SocialOptions => socialOptionsFromEnv() },
    { provide: SOCIAL_SECRET_BOX, useFactory: (): SecretBox | null => secretBoxFromEnv() },
    {
      // One client for what is sent and what is read: one request at a time to Buffer (T-2330).
      provide: BufferClient,
      useFactory: (store: PostgresSocialPostStore, box: SecretBox | null): BufferClient =>
        new BufferClient(store, box),
      inject: [PostgresSocialPostStore, SOCIAL_SECRET_BOX],
    },
    {
      provide: SOCIAL_PUBLISHER,
      useFactory: (
        store: PostgresSocialPostStore,
        box: SecretBox | null,
        client: BufferClient,
      ): SocialPublisher => new BufferPublisher(store, box, fetch, { client }),
      inject: [PostgresSocialPostStore, SOCIAL_SECRET_BOX, BufferClient],
    },
    {
      provide: SOCIAL_INSIGHTS_SOURCE,
      useFactory: (client: BufferClient): SocialInsightsSource => new BufferInsights(client),
      inject: [BufferClient],
    },
    {
      provide: VIDEO_RENDERER,
      useFactory: (fixtures: FixturesService): VideoRenderer => videoRendererFromEnv(fixtures),
      inject: [FixturesService],
    },
  ],
  exports: [SocialPublishingService, SocialLedger, SOCIAL_INSIGHTS_SOURCE],
})
export class SocialPublishingModule {}
