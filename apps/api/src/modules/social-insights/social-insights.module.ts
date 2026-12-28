import { Module } from '@nestjs/common';
import { AgentsConsoleModule } from '../agents-console/agents-console.module';
import { FailureCountsModule } from '../failure-counts/failure-counts.module';
import { SocialPublishingModule } from '../social-publishing/social-publishing.module';
import { SocialLearningStore } from './internal/learning-store';
import { SocialReadingStore } from './internal/reading-store';
import { SocialInsightsScheduler } from './social-insights-scheduler.service';
import { SocialInsightsController } from './social-insights.controller';
import { SocialInsightsService } from './social-insights.service';
import { SocialLearningController } from './social-learning.controller';

/**
 * How the social posts were received (T-2331, D-600). Reads what became of the
 * posts through `SocialLedger` and their counts through the
 * `SOCIAL_INSIGHTS_SOURCE` port, both `social-publishing`'s; that module knows
 * nothing of this one, and nothing here publishes or changes a post.
 */
@Module({
  imports: [AgentsConsoleModule, SocialPublishingModule, FailureCountsModule],
  controllers: [SocialInsightsController, SocialLearningController],
  providers: [
    SocialReadingStore,
    SocialLearningStore,
    SocialInsightsScheduler,
    SocialInsightsService,
  ],
})
export class SocialInsightsModule {}
