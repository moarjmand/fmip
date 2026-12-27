import { Injectable } from '@nestjs/common';
import type { ConsoleSiteFeature, ConsoleSiteMatch } from '@fmip/contracts';
import type { PoolClient } from 'pg';
import {
  type ClearOutcome,
  type FeatureOutcome,
  PostgresFeatureStore,
  clearFeature,
  featureMatch,
} from './internal/feature-store';

/**
 * The homepage module's public surface for other boundaries (T-1641): which
 * matches an editor features now (T-1161, D-153), the same features
 * `GET /featured-matches` lists, so the moments' big one (D-299) ranks a
 * featured match as the homepage's hero does; and, for the agents console
 * (T-2302, D-591), the matches that can be featured and the two changes
 * inside its transaction.
 */
@Injectable()
export class HomepageFeatureService {
  constructor(private readonly store: PostgresFeatureStore) {}

  /** The fixture ids featured now, newest feature first. */
  async featuredFixtureIds(): Promise<string[]> {
    return (await this.store.live()).map((row) => row.fixture_id);
  }

  /** The matches featured now, newest feature first. */
  featuredMatches(): Promise<ConsoleSiteFeature[]> {
    return this.store.liveMatches();
  }

  /** Matches of these teams that can be featured now, soonest first. */
  openMatches(
    teamIds: readonly string[],
    days: number,
    limit: number,
  ): Promise<ConsoleSiteMatch[]> {
    return this.store.openMatches(teamIds, days, limit);
  }

  featureWithin(
    client: PoolClient,
    given: { fixtureId: string; actorId: string; note: string; hours: number; reason: string },
  ): Promise<FeatureOutcome> {
    return featureMatch(client, given);
  }

  clearWithin(
    client: PoolClient,
    given: { fixtureId: string; actorId: string; reason: string; seen: string },
  ): Promise<ClearOutcome> {
    return clearFeature(client, given);
  }
}
