import { Injectable } from '@nestjs/common';
import type { SocialInsightsView } from '@fmip/contracts';
import { SOCIAL_INSIGHT_DAYS, SOCIAL_INSIGHT_WEEKS } from '@fmip/contracts/console';
import { SocialLedger } from '../social-publishing/social-ledger.service';
import { baselineOf } from './internal/experiment-result';
import { insightsView } from './internal/insights-view';
import { SocialLearningStore } from './internal/learning-store';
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
    private readonly learning: SocialLearningStore,
  ) {}

  /** `reader`: the console person who asks, whose own marks are theirs to change. */
  async view(reader: string, now = new Date()): Promise<SocialInsightsView> {
    const since = new Date(now.getTime() - SOCIAL_INSIGHT_DAYS * 86_400_000);
    const experiments = await this.learning.experiments(now);
    // An experiment is read against the days before it, which may be older than the page's.
    const oldest = experiments
      .map((e) => new Date(`${baselineOf(e).from}T00:00:00Z`).getTime() - 3_600_000)
      .reduce((a, b) => Math.min(a, b), since.getTime());
    // One after another: each asks a few things at once, of a pool the public's requests share.
    const outcomes = await this.ledger.outcomes(now, SOCIAL_INSIGHT_WEEKS);
    const [posts, reading, followers] = await Promise.all([
      this.ledger.published(new Date(oldest), now),
      this.store.state(),
      this.learning.followers(now),
    ]);
    const [readings, checks, marks] = await Promise.all([
      this.store.readingsOf(posts),
      this.store.checksOf(posts),
      this.learning.marksOf(posts, reader),
    ]);
    return insightsView({
      now,
      since,
      reading,
      posts,
      readings,
      checks,
      outcomes,
      marks,
      experiments,
      followers,
    });
  }
}
