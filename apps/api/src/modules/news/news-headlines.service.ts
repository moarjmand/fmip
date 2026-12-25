import { Inject, Injectable } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../../database/database.module';

/** At most this many headlines a read: enough for any match's 72 hours, bounded all the same. */
export const HEADLINES_LIMIT = 500;

/**
 * Headlines linked by canonical id to some entities (T-1838, D-427 point 5),
 * read only, for another module that must know what is being said about a
 * match before it posts about it: the social posts' sensitive-topic check.
 *
 * Every language's headline of every article linked (`article_entity`, by
 * UUID, never by name) to one of the ids, published or fetched since the
 * given instant, hidden or not: over-reading only sends a post to a person.
 * A failed read throws; the caller counts that as sensitive (fail closed).
 * Beside them, how many stories name a match's clubs (`storiesNaming`).
 */
@Injectable()
export class NewsHeadlines {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async recent(entityIds: readonly string[], since: Date): Promise<string[]> {
    if (entityIds.length === 0) return [];
    const { rows } = await this.pool.query<{ headline: string }>(
      `SELECT v.headline
         FROM article_entity e
         JOIN article a ON a.id = e.article_id
         JOIN article_version v ON v.article_id = a.id
        WHERE e.entity_type IN ('fixture', 'team')
          AND e.entity_id = ANY($1::uuid[])
          AND (v.published_at >= $2 OR a.fetched_at >= $2)
        GROUP BY v.headline
        ORDER BY max(v.published_at) DESC
        LIMIT ${HEADLINES_LIMIT}`,
      [[...entityIds], since.toISOString()],
    );
    return rows.map((r) => r.headline);
  }

  /**
   * How many distinct English stories published since an instant name either
   * club of each match (T-2276, D-567): the social posts' measure of how much
   * a match is talked about. Counted by story, so ten outlets on one event are
   * one; a hidden story is not counted. A match nobody names counts zero.
   */
  async storiesNaming(
    matches: readonly { id: string; teams: readonly [string, string] }[],
    since: Date,
  ): Promise<Map<string, number>> {
    if (matches.length === 0) return new Map();
    const { rows } = await this.pool.query<{ id: string; stories: number }>(
      `WITH side AS (
         SELECT * FROM unnest($1::uuid[] || $1::uuid[], $2::uuid[] || $3::uuid[]) AS s(match_id, team_id)
       ), named AS MATERIALIZED (
         SELECT DISTINCT e.entity_id AS team_id, a.story_id
           FROM article_entity e
           JOIN article a ON a.id = e.article_id
           JOIN article_version v ON v.article_id = a.id
          WHERE e.entity_type = 'team'
            AND e.entity_id = ANY($2::uuid[] || $3::uuid[])
            AND (v.language = 'en' OR v.language LIKE 'en-%')
            AND v.published_at >= $4
            AND NOT EXISTS (SELECT 1 FROM story_hidden h WHERE h.story_id = a.story_id)
       )
       SELECT s.match_id AS id, count(DISTINCT n.story_id)::int AS stories
         FROM side s LEFT JOIN named n ON n.team_id = s.team_id
        GROUP BY s.match_id`,
      [
        matches.map((m) => m.id),
        matches.map((m) => m.teams[0]),
        matches.map((m) => m.teams[1]),
        since.toISOString(),
      ],
    );
    return new Map(rows.map((r) => [r.id, r.stories]));
  }
}
