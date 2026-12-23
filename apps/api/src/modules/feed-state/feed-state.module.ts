import { Module } from '@nestjs/common';
import { FeedStateService } from './feed-state.service';

/**
 * Whether the matches' provider is refusing us (T-2198, D-534). Imports
 * nothing, so ingestion, which hears the refusal, and the fixtures and catalog
 * boundaries, which must say it, share it without a cycle.
 */
@Module({
  providers: [FeedStateService],
  exports: [FeedStateService],
})
export class FeedStateModule {}
