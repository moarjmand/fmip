import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { shownArticleSql } from './shown-article';

/**
 * T-2068: the news lists join a story's shown article by
 * `shownArticleSql`, written out so the planner inlines it, rather than by
 * `story_shown_article()`. The two must pick the same article for every
 * story and reader: promoted or not, sources shown only to their own
 * language's readers, a dropped publisher, a hidden story, ties on fetch.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const LOCALES = [null, 'en', 'en-GB', 'fa', 'fa-IR', 'de', 'pt'];

describe('shownArticleSql', () => {
  it('puts each expression where the function has its parameter', () => {
    const sql = shownArticleSql('x.story', 'x.promoted', '$7::text');
    expect(sql).toContain('shown_h.story_id = x.story');
    expect(sql).toContain('WHEN $7::text IS NULL THEN x.promoted');
    expect(sql).toContain(
      'news_visible_to(shown_src.same_language_only, shown_src.language, $7::text)',
    );
    expect(sql).not.toContain('story_shown_article');
  });
});

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'shownArticleSql against story_shown_article()',
  () => {
    let pool: Pool;
    const stories: string[] = [];
    const sources: string[] = [];
    let user: string;

    async function source(
      tag: string,
      language: string,
      sameLanguageOnly: boolean,
      dropped: boolean,
    ): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO news_source (name, homepage_url, feed_url, kind, rights, language,
                                  same_language_only, dropped_at, dropped_reason)
         VALUES ($1, 'https://shown.test', $2, 'rss', 'headline', $3, $4,
                 CASE WHEN $5::boolean THEN now() END,
                 CASE WHEN $5::boolean THEN 'spec: a dropped publisher' END)
         RETURNING id`,
        [
          `Shown ${tag} ${RUN}`,
          `https://shown.test/${tag}-${RUN}.xml`,
          language,
          sameLanguageOnly,
          dropped,
        ],
      );
      sources.push(rows[0]!.id);
      return rows[0]!.id;
    }

    /** A story with one article per source given, the `promote`-th promoted (or none). */
    async function story(
      articles: { source: string; fetchedAt: string }[],
      promote: number | null,
      hidden = false,
    ): Promise<void> {
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO story DEFAULT VALUES RETURNING id`,
      );
      const storyId = rows[0]!.id;
      stories.push(storyId);
      const ids: string[] = [];
      for (const [i, a] of articles.entries()) {
        const article = await pool.query<{ id: string }>(
          `INSERT INTO article (source_id, story_id, external_id, url, fetched_at)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [a.source, storyId, `${storyId}-${i}`, `https://shown.test/${storyId}/${i}`, a.fetchedAt],
        );
        ids.push(article.rows[0]!.id);
      }
      if (promote !== null) {
        await pool.query(`UPDATE story SET promoted_article_id = $2 WHERE id = $1`, [
          storyId,
          ids[promote],
        ]);
      }
      if (hidden) {
        await pool.query(
          `INSERT INTO story_hidden (story_id, hidden_by, reason) VALUES ($1, $2, 'spec')`,
          [storyId, user],
        );
      }
    }

    beforeAll(async () => {
      pool = new Pool({ connectionString: DATABASE_URL });
      const account = await pool.query<{ id: string }>(
        `INSERT INTO user_account (username, display_name, email, email_verified_at, country_id,
                                   preferred_language, timezone, accepted_rules_at, status)
         VALUES ($1, $1, $1 || '@example.test', now(), (SELECT id FROM country ORDER BY id LIMIT 1),
                 'en', 'UTC', now(), 'active')
         RETURNING id`,
        [`shown_${RUN}`],
      );
      user = account.rows[0]!.id;
      const en = await source('en', 'en', false, false);
      const enGb = await source('en-gb', 'en-GB', false, false);
      const fa = await source('fa', 'fa', false, false);
      const faOnly = await source('fa-only', 'fa', true, false);
      const deOnly = await source('de-only', 'de', true, false);
      const dropped = await source('dropped', 'en', false, true);
      const t1 = '2026-12-01T10:00:00Z';
      const t2 = '2026-12-01T11:00:00Z';
      // The promoted report, and newer ones from other publishers.
      await story(
        [
          { source: en, fetchedAt: t1 },
          { source: fa, fetchedAt: t2 },
          { source: faOnly, fetchedAt: t2 },
        ],
        0,
      );
      // The promoted report is shown only to its own language's readers.
      await story(
        [
          { source: faOnly, fetchedAt: t1 },
          { source: enGb, fetchedAt: t1 },
          { source: deOnly, fetchedAt: t2 },
        ],
        0,
      );
      // The promoted report's publisher was dropped: it is still the story's.
      await story(
        [
          { source: dropped, fetchedAt: t2 },
          { source: en, fetchedAt: t1 },
        ],
        0,
      );
      // A dropped publisher's report that is not promoted is never shown.
      await story(
        [
          { source: dropped, fetchedAt: t2 },
          { source: fa, fetchedAt: t1 },
        ],
        1,
      );
      // No promoted report; two reports fetched at the same instant.
      await story(
        [
          { source: en, fetchedAt: t1 },
          { source: enGb, fetchedAt: t1 },
          { source: faOnly, fetchedAt: t1 },
        ],
        null,
      );
      // Only a report shown to its own language's readers.
      await story([{ source: deOnly, fetchedAt: t1 }], 0);
      // A hidden story shows nothing.
      await story([{ source: en, fetchedAt: t1 }], 0, true);
    });

    afterAll(async () => {
      if (stories.length > 0) {
        await pool.query(`DELETE FROM story_hidden WHERE story_id = ANY($1::uuid[])`, [stories]);
        await pool.query(`UPDATE story SET promoted_article_id = NULL WHERE id = ANY($1::uuid[])`, [
          stories,
        ]);
        await pool.query(`DELETE FROM article WHERE story_id = ANY($1::uuid[])`, [stories]);
        await pool.query(`DELETE FROM story WHERE id = ANY($1::uuid[])`, [stories]);
      }
      if (sources.length > 0) {
        await pool.query(`DELETE FROM news_source WHERE id = ANY($1::uuid[])`, [sources]);
      }
      if (user !== undefined) await pool.query(`DELETE FROM user_account WHERE id = $1`, [user]);
      await pool.end();
    });

    it('picks what the function picks for every story and reader', async () => {
      const { rows } = await pool.query<{
        story_id: string;
        locale: string | null;
        by_function: string | null;
        written_out: string | null;
      }>(
        `SELECT s.id AS story_id, l.locale,
                story_shown_article(s.id, s.promoted_article_id, l.locale) AS by_function,
                ${shownArticleSql('s.id', 's.promoted_article_id', 'l.locale')} AS written_out
           FROM story s
          CROSS JOIN unnest($2::text[]) AS l(locale)
          WHERE s.id = ANY($1::uuid[])`,
        [stories, LOCALES],
      );
      expect(rows).toHaveLength(stories.length * LOCALES.length);
      for (const row of rows) expect(row.written_out, JSON.stringify(row)).toBe(row.by_function);
      // The cases are not all alike: some readers are shown nothing, and the
      // hidden story is shown to no one.
      expect(rows.some((r) => r.by_function === null)).toBe(true);
      expect(rows.some((r) => r.by_function !== null)).toBe(true);
    });
  },
);
