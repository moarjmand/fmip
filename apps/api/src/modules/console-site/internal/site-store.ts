import { Inject, Injectable } from '@nestjs/common';
import type { ConsoleSiteAction, ConsoleSiteChange, ConsoleSiteNamed } from '@fmip/contracts';
import { CONSOLE_SITE_ACTIONS } from '@fmip/contracts/console';
import { Pool } from 'pg';
import { PG_POOL } from '../../../database/database.module';

const ORDER_SET: ConsoleSiteAction = 'catalog.competition_order_set';

/**
 * The last changes of the settings on the page, whoever made them: this page,
 * the site's own pages and the server's command all write `audit_log`, so that
 * is what is read (T-2303, D-590 point 5). Rows of one save are one change:
 * they have the same author, action and instant, which is the transaction's.
 * An order set one competition at a time, as the site's own page and the
 * server's command do it, is one change too: sixteen lines would hide the rest.
 */
@Injectable()
export class ConsoleSiteStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async changes(limit: number): Promise<ConsoleSiteChange[]> {
    const { rows } = await this.pool.query<{
      by: string;
      action: ConsoleSiteAction;
      at: Date;
      reason: string;
      count: number;
      locale: string | null;
      about: string | null;
      entities: ConsoleSiteNamed[] | null;
    }>(
      `WITH change AS (
         SELECT a.actor_id, a.action, max(a.created_at) AS created_at, a.reason,
                count(DISTINCT a.target_id)::int AS count, a.next ->> 'locale' AS locale,
                min(a.target_type) AS target_type, min(a.target_id) AS target_id
           FROM audit_log a
          WHERE a.action = ANY($1)
          GROUP BY a.actor_id, a.action, a.reason, a.next ->> 'locale',
                   CASE WHEN a.action = $3 THEN date_trunc('hour', a.created_at)
                        ELSE a.created_at END
          ORDER BY max(a.created_at) DESC
          LIMIT $2
       )
       SELECT u.username AS by, ch.action, ch.created_at AS at, ch.reason, ch.count, ch.locale,
              CASE ch.target_type
                WHEN 'incident_switch' THEN ch.target_id
                WHEN 'locale' THEN ch.target_id
                WHEN 'story' THEN (
                  SELECT v.headline
                    FROM article a JOIN article_version v ON v.article_id = a.id
                    JOIN story s ON s.id = ch.target_id::uuid
                   WHERE a.story_id = s.id OR a.id = s.promoted_article_id
                   ORDER BY (a.id = s.promoted_article_id) DESC NULLS LAST,
                            a.fetched_at DESC, v.version_number DESC, v.id
                   LIMIT 1)
              END AS about,
              CASE ch.target_type
                WHEN 'competition' THEN (
                  SELECT jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name))
                    FROM competition c WHERE ch.count = 1 AND c.id = ch.target_id::uuid)
                WHEN 'fixture' THEN (
                  SELECT jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name)
                                   ORDER BY p.side DESC)
                    FROM fixture_participant p JOIN team t ON t.id = p.team_id
                   WHERE p.fixture_id = ch.target_id::uuid)
              END AS entities
         FROM change ch JOIN user_account u ON u.id = ch.actor_id
        ORDER BY ch.created_at DESC, ch.action`,
      [CONSOLE_SITE_ACTIONS, limit, ORDER_SET],
    );
    return rows.map((row) => ({
      ...row,
      at: row.at.toISOString(),
      entities: row.entities ?? [],
    }));
  }
}
