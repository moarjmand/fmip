import { Module } from '@nestjs/common';
import { FailureCountsModule } from '../failure-counts/failure-counts.module';
import { SocialPublishingModule } from '../social-publishing/social-publishing.module';
import { SocialReadingStore } from './internal/reading-store';
import { SocialInsightsScheduler } from './social-insights-scheduler.service';

/**
 * How the social posts were received (T-2331, D-600). Reads what became of the
 * posts through `SocialLedger` and their counts through the
 * `SOCIAL_INSIGHTS_SOURCE` port, both `social-publishing`'s; that module knows
 * nothing of this one, and nothing here publishes or changes a post.
 */
@Module({
  imports: [SocialPublishingModule, FailureCountsModule],
  providers: [SocialReadingStore, SocialInsightsScheduler],
})
export class SocialInsightsModule {}
