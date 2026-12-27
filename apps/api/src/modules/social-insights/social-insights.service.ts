import { Injectable } from '@nestjs/common';
import type { SocialInsightsView } from '@fmip/contracts';
import { SOCIAL_INSIGHT_DAYS, SOCIAL_INSIGHT_WEEKS } from '@fmip/contracts/console';
import { SocialLedger } from '../social-publishing/social-ledger.service';
import { insightsView } from './internal/insights-view';
import { SocialReadingStore } from './internal/reading-store';

/**
 * What the console's page on the posts' reception shows (T-2332, D-601): what
 * publishing recorded of the posts, read through `SocialLedger`, against the
 * counts kept of them. Our own tables only; the provider is never asked here.
 */
@Injectable()
export class SocialInsightsService {
  constructor(
    private readonly ledger: SocialLedger,
    private readonly store: SocialReadingStore,
  ) {}

  async view(now = new Date()): Promise<SocialInsightsView> {
    const since = new Date(now.getTime() - SOCIAL_INSIGHT_DAYS * 86_400_000);
    // One after another: each asks a few things at once, of a pool the public's requests share.
    const outcomes = await this.ledger.outcomes(now, SOCIAL_INSIGHT_WEEKS);
    const [posts, reading] = await Promise.all([
      this.ledger.published(since, now),
      this.store.state(),
    ]);
    const [readings, checks] = await Promise.all([
      this.store.readingsOf(posts),
      this.store.checksOf(posts),
    ]);
    return insightsView({ now, reading, posts, readings, checks, outcomes });
  }
}
