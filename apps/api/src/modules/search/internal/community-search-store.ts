import { Inject, Injectable } from '@nestjs/common';
import type { GroupSearchResult, MemberSearchResult, StorySearchResult } from '@fmip/contracts';
import { hiddenHeadline, notFootballOf } from '@fmip/ingestion';
import { Pool } from 'pg';
import { GROUP_SIZE_SQL } from '../../../database/group-size';
import { PG_POOL } from '../../../database/database.module';
import { prefixOf } from './prefix';
import { MIN_SIMILARITY, queryAtMinSimilarity } from './search-store';

/** Rows read past a search's limit, for the headlines D-413 and D-426 leave out (T-1818, T-1833). */
const HIDDEN_HEADROOM = 10;

/**
 * SQL for the kinds members and publishers make (T-642, D-087): the same
 * matching as the catalog's -- `search_key()` on both sides, trigram word
 * similarity or prefix, the same threshold -- so a headline, a group name and
 * a display name fold accents and Arabic-script letter forms exactly as a
 * team's name does.
 *
 * **Who can be found is decided here, in the WHERE clause, and nowhere else.**
 * Nothing is fetched and filtered afterwards, so a row the rules exclude never
 * leaves the database:
 *
 *   - a story is its promoted original from a source that has not been
 *     dropped (the news page's own rule, D-061), headline and link only;
 *   - a group is public or discoverable -- invite-only is never a result,
 *     because being found is exactly what that visibility withholds;
 *   - a member has an active account and a **public** profile (no
 *     `privacy_setting` row means public, as everywhere else). A friends-only
 *     profile is not a result even for a friend: search is not the place a
 *     friendship is looked up, and a guest and a member must not be able to
 *     tell a friends-only member from one who does not exist. When the viewer
 *     is signed in, `users_blocked()` removes anybody on either side of a
 *     block.
 */
@Injectable()
export class PostgresCommunitySearchStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** Over the report each story shows this reader (D-178); no locale, the promoted original. */
  async stories(
    q: string,
    limit: number,
    locale: string | null = null,
  ): Promise<StorySearchResult[]> {
    // T-1845: only the stories a matching headline belongs to are scored --
    // by the article's story, or by the story that promotes the article --
    // found through the trigram index on article_version's headlines, in
    // place of resolving every story's shown article first (2.6 s on
    // production). Every headline the score can keep matches here.
    const rows = await queryAtMinSimilarity<{
      story_id: string;
      headline: string;
      language: string;
      source_name: string;
      url: string;
      published_at: Date | null;
      score: string;
      summary: string | null;
      categories: string[] | null;
      feed_url: string | null;
      searched: boolean;
      entity_types: ('team' | 'competition' | 'person' | 'fixture')[];
    }>(
      this.pool,
      `WITH q AS (SELECT search_key($1) AS key),
       matching AS (
         SELECT DISTINCT mv.article_id
           FROM article_version mv
          WHERE search_key($1) <% search_key(mv.headline)
             OR search_key(mv.headline) LIKE ${prefixOf('search_key($1)')}
       ),
       candidates AS (
         SELECT ma.story_id AS id FROM article ma JOIN matching m ON m.article_id = ma.id
         UNION
         SELECT ms.id FROM story ms JOIN matching m ON m.article_id = ms.promoted_article_id
       ),
       hits AS (
         SELECT DISTINCT ON (s.id)
                s.id AS story_id, v.headline, v.language, src.name AS source_name, a.url,
                v.published_at, v.summary, src.feed_url, src.via_source_id IS NOT NULL AS searched,
                a.id AS article_id,
                GREATEST(
                  word_similarity(q.key, search_key(v.headline)),
                  CASE WHEN search_key(v.headline) LIKE ${prefixOf('q.key')} THEN 1 ELSE 0 END
                ) AS score
           FROM story s
           JOIN candidates cs ON cs.id = s.id
           JOIN article a ON a.id = story_shown_article(s.id, s.promoted_article_id, $4::text)
           JOIN news_source src ON src.id = a.source_id AND src.dropped_at IS NULL
           -- The newest version in each language: an older headline is what
           -- the story used to say, not what it says.
           JOIN LATERAL (
             SELECT DISTINCT ON (language) headline, summary, language, published_at
               FROM article_version
              WHERE article_id = a.id
              ORDER BY language, created_at DESC, version_number DESC
           ) v ON TRUE
           CROSS JOIN q
          ORDER BY s.id, score DESC, v.language
       )
       SELECT story_id, headline, language, source_name, url, published_at,
              round(score::numeric, 3)::text AS score,
              summary, feed_url, searched,
              (SELECT array_agg(ac.category ORDER BY ac.position, ac.category)
                 FROM article_category ac WHERE ac.article_id = hits.article_id) AS categories,
              ARRAY(SELECT DISTINCT e.entity_type FROM article m
                      JOIN article_entity e ON e.article_id = m.id
                     WHERE m.story_id = hits.story_id) AS entity_types
         FROM hits
        WHERE score >= $3
        ORDER BY score DESC, published_at DESC NULLS LAST, story_id
        LIMIT $2`,
      [q, limit + HIDDEN_HEADROOM, MIN_SIMILARITY, locale],
    );
    // T-1818 (D-413): a headline on the named list is not shown, nor (T-1841,
    // D-429) a story about another sport, by the news lists' one rule; read
    // past the limit so the ones left out leave no gap.
    const shown = rows
      .filter(
        (r) =>
          hiddenHeadline(r.headline) === null &&
          notFootballOf({
            headline: r.headline,
            summary: r.summary,
            categories: r.categories ?? [],
            feedUrl: r.feed_url,
            url: r.url,
            searched: r.searched,
            filedTo: r.entity_types,
          }) === null,
      )
      .slice(0, limit);
    return shown.map((r) => ({
      story_id: r.story_id,
      headline: r.headline,
      language: r.language,
      source_name: r.source_name,
      url: r.url,
      published_at: r.published_at?.toISOString() ?? null,
      score: Number(r.score),
    }));
  }

  async groups(q: string, limit: number): Promise<GroupSearchResult[]> {
    const { rows } = await this.pool.query<{
      slug: string;
      name: string;
      visibility: GroupSearchResult['visibility'];
      member_count: number;
      robot_count: number;
      score: string;
    }>(
      `WITH q AS (SELECT search_key($1) AS key),
       hits AS (
         SELECT g.slug, g.name, g.visibility,
                ${GROUP_SIZE_SQL},
                GREATEST(
                  word_similarity(q.key, search_key(g.name)),
                  CASE WHEN search_key(g.name) LIKE ${prefixOf('q.key')} THEN 1 ELSE 0 END,
                  CASE WHEN g.slug LIKE ${prefixOf('q.key')} THEN 1 ELSE 0 END
                ) AS score
           FROM user_group g CROSS JOIN q
          WHERE g.visibility IN ('public', 'discoverable') AND g.closed_at IS NULL
       )
       SELECT slug, name, visibility, member_count, robot_count, round(score::numeric, 3)::text AS score
         FROM hits
        WHERE score >= $3
        ORDER BY score DESC, member_count DESC, name, slug
        LIMIT $2`,
      [q, limit, MIN_SIMILARITY],
    );
    return rows.map((r) => ({
      slug: r.slug,
      name: r.name,
      visibility: r.visibility,
      member_count: r.member_count,
      robot_count: r.robot_count,
      score: Number(r.score),
    }));
  }

  async members(q: string, viewerId: string | null, limit: number): Promise<MemberSearchResult[]> {
    const { rows } = await this.pool.query<{
      username: string;
      display_name: string;
      score: string;
    }>(
      `WITH q AS (SELECT search_key($1) AS key),
       hits AS (
         SELECT u.username, u.display_name, u.kind = 'person' AS person,
                GREATEST(
                  word_similarity(q.key, search_key(u.display_name)),
                  CASE WHEN search_key(u.display_name) LIKE ${prefixOf('q.key')} THEN 1 ELSE 0 END,
                  CASE WHEN u.username LIKE ${prefixOf('q.key')} THEN 1 ELSE 0 END
                ) AS score
           FROM user_account u
           CROSS JOIN q
           LEFT JOIN privacy_setting ps ON ps.user_id = u.id
          WHERE u.status = 'active'
            AND COALESCE(ps.profile_visibility, 'public') = 'public'
            AND ($4::uuid IS NULL OR NOT users_blocked($4::uuid, u.id))
       )
       SELECT username, display_name, round(score::numeric, 3)::text AS score
         FROM hits
        WHERE score >= $3
        -- Twenty names that begin alike must not push out the person looked for (T-2473).
        ORDER BY score DESC, person DESC, username
        LIMIT $2`,
      [q, limit, MIN_SIMILARITY, viewerId],
    );
    return rows.map((r) => ({
      username: r.username,
      display_name: r.display_name,
      score: Number(r.score),
    }));
  }
}
