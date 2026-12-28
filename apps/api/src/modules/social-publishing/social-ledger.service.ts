import { Inject, Injectable } from '@nestjs/common';
import type { SocialNetwork } from '@fmip/contracts';
import type { Pool } from 'pg';
import { PG_POOL } from '../../database/database.module';
import { PostgresSocialPostStore } from './internal/social-post-store';
import { SOCIAL_PUBLISHER, type SocialPublisher } from './social-publisher.port';

/** One of our posts that went out, and the provider's reference to it. */
export interface SentPost {
  id: string;
  network: SocialNetwork;
  providerRef: string;
  /** When the job took its slot and sent it: a post settled by hand is published days later. */
  sentAt: Date;
}

/**
 * What became of the posts, read-only, for the module that looks back on them
 * (T-2331, D-600: `social-insights`). The tables stay this module's; nothing
 * here writes, and nothing here is used by the job that publishes.
 */
@Injectable()
export class SocialLedger {
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly posts: PostgresSocialPostStore,
    @Inject(SOCIAL_PUBLISHER) private readonly publisher: SocialPublisher,
  ) {}

  /** The posts published from a time on, newest first. */
  async sent(since: Date): Promise<SentPost[]> {
    const { rows } = await this.pool.query<SentPost>(
      `SELECT id, network, provider_ref AS "providerRef", claimed_at AS "sentAt"
         FROM social_post
        WHERE state = 'published' AND published_at >= $1
        ORDER BY published_at DESC`,
      [since.toISOString()],
    );
    return rows;
  }

  /** When the publishing service's key was last entered; null without one. Never the key. */
  async keySetAt(): Promise<Date | null> {
    return (await this.posts.credentialRecord(this.publisher.provider))?.set_at ?? null;
  }
}
