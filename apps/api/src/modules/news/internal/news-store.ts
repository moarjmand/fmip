import { Inject, Injectable } from '@nestjs/common';
import type { NewsItemSignals } from '@fmip/ingestion';
import { Pool, type PoolClient } from 'pg';
import { PG_POOL } from '../../../database/database.module';

export type NewsRights = 'headline' | 'summary' | 'full_text';

export interface NewsSourceRow {
  id: string;
  name: string;
  homepage_url: string;
  feed_url: string;
  kind: 'rss' | 'atom';
  rights: NewsRights;
  language: string;
}

export type FetchStatus = 'succeeded' | 'partial' | 'failed';

export interface VersionFields {
  headline: string;
  summary: string | null;
  byline: string | null;
  published_at: string | null;
}

/** How the linker decides (T-142); the values live in `NewsClusteringService`. */
export interface LinkRule {
  /** A name or alias shorter than this, after folding, is too common a word to link on. */
  minimumKeyLength: number;
  /** How far from the article's time a match between the linked teams may kick off. */
  fixtureWindow: string;
  /**
   * Whether persons are linked (T-1006, D-126). Off until the rule's
   * precision has been measured on a hand-checked sample and met the bar.
   */
  persons: boolean;
}

/** A person the rule would link to an article, and the words it matched on. */
export interface PersonCandidate {
  person_id: string;
  name: string;
  key: string;
}

/** What an article may be linked to (the `article_entity_type_check` of the schema). */
export const LINK_TYPES = ['team', 'competition', 'fixture', 'person'] as const;
export type LinkType = (typeof LINK_TYPES)[number];

/** One link of an article to our football: by id on both sides, never by name (rule 1). */
export interface EntityLink {
  article_id: string;
  entity_type: LinkType;
  entity_id: string;
}

/**
 * What today's rule would change on one stored article (T-1988, D-474),
 * measured by running the linker and undoing it.
 */
export interface LinkProbe {
  /** The article's links as stored. */
  before: EntityLink[];
  /** Links the rule makes that the article lacks. */
  added: EntityLink[];
  /** Stored links the rule would not make now; the re-link job keeps them. */
  dropped: EntityLink[];
}

/** An article's time (first publication, else first fetch) and its headlines. */
export interface ArticleHead {
  id: string;
  at: string;
  /** The publisher's own newest headline: the words the rule linked from. */
  headline: string;
  /** The newest translation's headline, when there is one. */
  translation: string | null;
}

/**
 * The women's and youth evidence an article carries (T-1996, D-476), as the
 * linker reads it (`news_womens_evidence`, `news_youth_evidence`): "words",
 * "address <path>", "category <the publisher's>", "name <full name>";
 * "age-group label", "youth competition", "side with an age group".
 */
export interface LinkEvidence {
  women: string[];
  youth: string[];
}

/** What the women's and youth rules read of a linked team or competition. */
export interface EntityClass {
  gender: 'men' | 'women';
  /** A team's kind; null for a competition. */
  kind: 'club' | 'national' | null;
  age_group: string;
}

/** How long a re-link probe waits for a lock the news job holds on the same article. */
export const PROBE_LOCK_TIMEOUT = '5s';

export const linkKey = (l: EntityLink): string => `${l.article_id}/${l.entity_type}/${l.entity_id}`;

const minus = (a: EntityLink[], b: EntityLink[]): EntityLink[] => {
  const known = new Set(b.map(linkKey));
  return a.filter((l) => !known.has(linkKey(l)));
};

const LINKS_OF = `SELECT article_id, entity_type, entity_id FROM article_entity
                   WHERE article_id = ANY($1::uuid[])
                   ORDER BY article_id, entity_type, entity_id`;

export interface DuplicateRule {
  /** How far apart in time two reports of one event may be. */
  window: string;
  /** Trigram similarity of the headlines with the linked names removed, 0..1. */
  threshold: number;
}

/** When two reports with the same headline are one report (T-1396, D-211). */
export interface SameHeadlineRule {
  /** How far apart in time they may be. */
  window: string;
  /** Trigram similarity their summaries must reach when both have one, 0..1. */
  summaryAgreement: number;
}

/**
 * How long a source's run may stay open before the next run closes it as
 * abandoned (T-1400, D-215). A feed or GNews run takes seconds; the transport
 * gives up on a request long before this.
 */
export const ABANDONED_AFTER = '15 minutes';

/** `lower(host)` without `www.`, of a URL column, in SQL (mirrors `siteHost`). */
export const HOST_OF = (column: string): string =>
  `lower(regexp_replace(substring(${column} from '^[a-zA-Z][a-zA-Z0-9+.-]*://([^/:?#]+)'), '^www\\.', ''))`;

/**
 * Whether two summaries let two equal headlines be one report: either has
 * none, or they read alike. Two different pieces a publisher gives the same
 * generic headline ("Offense, defense, coaching report card") differ here.
 */
const SUMMARIES_AGREE = (a: string, b: string, threshold: string): string =>
  `(${a} IS NULL OR ${b} IS NULL OR similarity(news_text_key(${a}), news_text_key(${b})) >= ${threshold})`;

/** An article's time: its first publication, else when it was first fetched. */
const FIRST_AT = (alias: string): string =>
  `COALESCE((SELECT min(published_at) FROM article_version WHERE article_id = ${alias}.id), ${alias}.fetched_at)`;

/**
 * The folded, whole-word form of a name: `search_key` (lower-cased, unaccented,
 * Arabic-folded) with every run of non-letters made one space, so "Paris
 * Saint-Germain" and "paris saint germain" are the same key and a match is a
 * match on whole words only.
 */
const KEY = (expr: string): string =>
  `btrim(regexp_replace(search_key(${expr}), '[^[:alnum:]]+', ' ', 'g'))`;

/**
 * The persons an article names (T-1006, D-126), as a CTE ending in `hit`:
 * `$1` is the article, `$2` the minimum key length.
 *
 * A person is a candidate only while they hold an open spell at a team the
 * story links, and is matched by their full name or a recorded alias, never
 * `known_as` and never one word: a key must be at least two words and `$2`
 * letters, so a surname alone ("Salah", "Silva") links nobody. The text is
 * every headline and summary of the article, folded as the team linker folds
 * them, matched on whole words. A key two squad members share links neither,
 * and so does a match inside another candidate's longer name that also
 * matched ("Bruno Guimaraes" inside "Bruno Guimaraes Rodrigues"): a name
 * that could be two people is nobody (rule 1).
 */
const PERSON_CANDIDATES = `
  WITH words AS (
    SELECT ' ' || ${KEY('v.headline')} || ' ' AS text FROM article_version v WHERE v.article_id = $1
    UNION ALL
    SELECT ' ' || ${KEY('v.summary')} || ' ' FROM article_version v
     WHERE v.article_id = $1 AND v.summary IS NOT NULL
  ),
  story_teams AS (
    SELECT DISTINCT e.entity_id AS team_id
      FROM article me
      JOIN article m ON m.story_id = me.story_id
      JOIN article_entity e ON e.article_id = m.id AND e.entity_type = 'team'
     WHERE me.id = $1
  ),
  squad AS (
    SELECT DISTINCT ps.person_id
      FROM player_spell ps JOIN story_teams st ON st.team_id = ps.team_id
     WHERE ps.end_date IS NULL
  ),
  keyed AS (
    SELECT s.person_id, ${KEY('p.full_name')} AS key
      FROM squad s JOIN person p ON p.id = s.person_id
    UNION
    SELECT s.person_id, ${KEY('a.alias')}
      FROM squad s JOIN entity_alias a ON a.entity_type = 'person' AND a.entity_id = s.person_id
  ),
  unique_key AS (
    SELECT key, (array_agg(person_id))[1] AS person_id
      FROM keyed
     WHERE length(key) >= $2 AND position(' ' IN key) > 0
     GROUP BY key
    HAVING count(DISTINCT person_id) = 1
  ),
  matched AS (
    SELECT DISTINCT u.person_id, u.key
      FROM unique_key u JOIN words w ON position(' ' || u.key || ' ' IN w.text) > 0
  ),
  hit AS (
    SELECT m.person_id, m.key
      FROM matched m
     WHERE NOT EXISTS (
             SELECT 1 FROM matched o
              WHERE o.person_id <> m.person_id
                AND (position(' ' || m.key || ' ' IN ' ' || o.key || ' ') > 0
                  OR position(' ' || o.key || ' ' IN ' ' || m.key || ' ') > 0))
  )`;

/** SQL for the news job (T-142). Writes only what the job may write. */
@Injectable()
export class PostgresNewsStore {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** Feed sources that may be read: not dropped, with a feed to read. */
  async activeSources(): Promise<NewsSourceRow[]> {
    const { rows } = await this.pool.query<NewsSourceRow>(
      `SELECT id, name, homepage_url, feed_url, kind, rights, language
         FROM news_source
        WHERE dropped_at IS NULL AND kind IN ('rss', 'atom') AND feed_url IS NOT NULL
        ORDER BY name`,
    );
    return rows;
  }

  /**
   * Opens a run. Throws a unique violation when one is already open for the
   * source. A run left open longer than `ABANDONED_AFTER` is closed first as
   * failed (T-1400, D-215): a run takes seconds, so one still open after that
   * belongs to a process that stopped mid-run (a deploy), and left open it
   * would refuse every later run of the source for good -- GNews stopped so on
   * production from 2026-10-11 20:05 UTC.
   */
  async startFetch(sourceId: string): Promise<string> {
    await this.pool.query(
      `UPDATE news_fetch
          SET status = 'failed', finished_at = now(),
              error = 'abandoned: still open after ${ABANDONED_AFTER}; the process running it stopped'
        WHERE source_id = $1 AND status = 'running'
          AND started_at < now() - interval '${ABANDONED_AFTER}'`,
      [sourceId],
    );
    const { rows } = await this.pool.query<{ id: string }>(
      `INSERT INTO news_fetch (source_id) VALUES ($1) RETURNING id`,
      [sourceId],
    );
    return rows[0]!.id;
  }

  async finishFetch(
    id: string,
    outcome: { status: FetchStatus; itemsSeen: number; itemsWritten: number; error: string | null },
  ): Promise<void> {
    await this.pool.query(
      `UPDATE news_fetch
          SET status = $2, finished_at = now(), items_seen = $3, items_written = $4, error = $5
        WHERE id = $1 AND status = 'running'`,
      [id, outcome.status, outcome.itemsSeen, outcome.itemsWritten, outcome.error],
    );
  }

  /**
   * The article for a feed item, by the identity the feed gave it. An item
   * seen before is touched (`fetched_at`, and the link, which publishers do
   * move); a new one gets a story of its own, which clustering may later merge.
   */
  async upsertArticle(
    sourceId: string,
    externalId: string,
    url: string,
  ): Promise<{ id: string; inserted: boolean }> {
    const existing = await this.pool.query<{ id: string }>(
      `UPDATE article SET fetched_at = now(), url = $3
        WHERE source_id = $1 AND external_id = $2
        RETURNING id`,
      [sourceId, externalId, url],
    );
    const found = existing.rows[0];
    if (found !== undefined) return { id: found.id, inserted: false };

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const story = await client.query<{ id: string }>(
        `INSERT INTO story DEFAULT VALUES RETURNING id`,
      );
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO article (source_id, story_id, external_id, url)
         VALUES ($1, $2, $3, $4)
         RETURNING id`,
        [sourceId, story.rows[0]!.id, externalId, url],
      );
      await client.query('COMMIT');
      return { id: rows[0]!.id, inserted: true };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /** Whether the source already has the item, by the identity its feed gave it. */
  async knownItem(sourceId: string, externalId: string): Promise<boolean> {
    const { rows } = await this.pool.query<{ found: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM article WHERE source_id = $1 AND external_id = $2) AS found`,
      [sourceId, externalId],
    );
    return rows[0]?.found === true;
  }

  /**
   * Stored article URLs, from any source, that contain `fragment` (a page's
   * host and path, as `articleUrlKey` begins): candidates the caller compares
   * by key. A narrowing, never the decision.
   */
  async urlsLike(fragment: string): Promise<string[]> {
    const { rows } = await this.pool.query<{ url: string }>(
      `SELECT url FROM article WHERE url ILIKE $1`,
      [`%${fragment.replace(/[\\%_]/g, (c) => `\\${c}`)}%`],
    );
    return rows.map((r) => r.url);
  }

  /**
   * The article in which the same publisher -- this source, or another row
   * on the same site -- already carries a report with this headline (folded
   * as the linker folds it) within the window of `at`, with a summary that
   * agrees; `null` when there is none (T-1396, D-211). One page reached by
   * two addresses, or listed by two of the publisher's feeds, is one report.
   */
  async samePublisherReport(
    sourceId: string,
    item: { headline: string; summary: string | null; at: string },
    rule: SameHeadlineRule,
  ): Promise<string | null> {
    const { rows } = await this.pool.query<{ id: string }>(
      `WITH me AS (
         SELECT id, ${HOST_OF('homepage_url')} AS host FROM news_source WHERE id = $1
       )
       SELECT b.id
         FROM article_version bv
         JOIN article b ON b.id = bv.article_id
         JOIN news_source bs ON bs.id = b.source_id
         CROSS JOIN me
        WHERE news_text_key(bv.headline) = news_text_key($2::text)
          AND news_text_key($2::text) <> ''
          AND (b.source_id = me.id OR ${HOST_OF('bs.homepage_url')} = me.host)
          AND ${SUMMARIES_AGREE('bv.summary', '$3::text', '$6::float8')}
          AND ${FIRST_AT('b')} BETWEEN $4::timestamptz - $5::interval AND $4::timestamptz + $5::interval
        LIMIT 1`,
      [sourceId, item.headline, item.summary, item.at, rule.window, rule.summaryAgreement],
    );
    return rows[0]?.id ?? null;
  }

  /**
   * The story in which another publisher already carries a report with the
   * same headline as this article, within the window and with a summary that
   * agrees -- a syndicated copy, or one story from two feeds -- or `null`
   * (T-1396, D-211). Unlike `duplicateOf`, no linked team is needed: the same
   * words are the same report, whatever it names.
   */
  async sameHeadlineStory(articleId: string, rule: SameHeadlineRule): Promise<string | null> {
    const { rows } = await this.pool.query<{ story_id: string }>(
      `WITH me AS (
         SELECT a.id, a.source_id, a.story_id, ${FIRST_AT('a')} AS at FROM article a WHERE a.id = $1
       )
       SELECT b.story_id
         FROM article_version mv
         CROSS JOIN me
         JOIN article_version bv ON news_text_key(bv.headline) = news_text_key(mv.headline)
         JOIN article b ON b.id = bv.article_id
        WHERE mv.article_id = $1
          AND news_text_key(mv.headline) <> ''
          AND b.id <> me.id AND b.source_id <> me.source_id AND b.story_id <> me.story_id
          AND ${SUMMARIES_AGREE('mv.summary', 'bv.summary', '$3::float8')}
          AND ${FIRST_AT('b')} BETWEEN me.at - $2::interval AND me.at + $2::interval
        ORDER BY ${FIRST_AT('b')} ASC, b.id
        LIMIT 1`,
      [articleId, rule.window, rule.summaryAgreement],
    );
    return rows[0]?.story_id ?? null;
  }

  /**
   * The item's category strings as the feed carried them this time (T-1002):
   * the stored set becomes this set, in the feed's order. True when anything
   * changed, so the caller knows the story's publisher type may have moved.
   */
  async replaceCategories(articleId: string, categories: readonly string[]): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{ category: string }>(
        `SELECT category FROM article_category WHERE article_id = $1 ORDER BY position FOR UPDATE`,
        [articleId],
      );
      const stored = rows.map((r) => r.category);
      if (stored.length === categories.length && stored.every((c, i) => c === categories[i])) {
        await client.query('ROLLBACK');
        return false;
      }
      // A string still carried keeps its `first_seen_at`; one no longer carried goes.
      await client.query(
        `DELETE FROM article_category WHERE article_id = $1 AND category <> ALL($2::text[])`,
        [articleId, [...categories]],
      );
      if (categories.length > 0) {
        await client.query(
          `INSERT INTO article_category (article_id, category, position)
           SELECT $1, c.category, (c.n - 1)::smallint
             FROM unnest($2::text[]) WITH ORDINALITY AS c(category, n)
           ON CONFLICT (article_id, category) DO UPDATE SET position = EXCLUDED.position`,
          [articleId, [...categories]],
        );
      }
      await client.query('COMMIT');
      return true;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /** The newest version in a language, or null when there is none yet. */
  async newestVersion(
    articleId: string,
    language: string,
  ): Promise<(VersionFields & { version_number: number }) | null> {
    const { rows } = await this.pool.query<VersionFields & { version_number: number }>(
      `SELECT version_number, headline, summary, byline, published_at
         FROM article_version
        WHERE article_id = $1 AND language = $2
        ORDER BY version_number DESC
        LIMIT 1`,
      [articleId, language],
    );
    return rows[0] ?? null;
  }

  /**
   * Whether the article has words yet, in any language. A run that ended
   * between the article's row and its first version leaves one without (T-2298).
   */
  async hasWords(articleId: string): Promise<boolean> {
    const { rows } = await this.pool.query<{ found: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM article_version WHERE article_id = $1) AS found`,
      [articleId],
    );
    return rows[0]?.found === true;
  }

  /**
   * The articles whose story has words and no original: an item that failed
   * between its words and its place (T-2396). In no order, so that one which
   * always fails does not stand before the others at every run. A story an
   * administrator hid is left as it is: joining another would show it again.
   */
  async leftOver(after: string, limit: number): Promise<string[]> {
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT a.id
         FROM story s
         JOIN article a ON a.story_id = s.id
        WHERE s.promoted_article_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM story_hidden h WHERE h.story_id = s.id)
          AND (SELECT min(v.created_at) FROM article_version v WHERE v.article_id = a.id)
              < now() - $1::interval
        ORDER BY random()
        LIMIT $2`,
      [after, limit],
    );
    return rows.map((r) => r.id);
  }

  /** Whether the article's story still has no original. */
  async isLeftOver(articleId: string): Promise<boolean> {
    const { rows } = await this.pool.query<{ left: boolean }>(
      `SELECT s.promoted_article_id IS NULL AS left
         FROM article a JOIN story s ON s.id = a.story_id WHERE a.id = $1`,
      [articleId],
    );
    return rows[0]?.left === true;
  }

  async addVersion(
    articleId: string,
    language: string,
    versionNumber: number,
    fields: VersionFields,
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO article_version
         (article_id, language, version_number, headline, summary, byline, published_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        articleId,
        language,
        versionNumber,
        fields.headline,
        fields.summary,
        fields.byline,
        fields.published_at,
      ],
    );
  }

  /**
   * Links the teams and competitions the article's headlines write as names
   * (`news_named_entities`, T-1396, D-211): the entity's own name or a
   * recorded alias as whole words, capitalised where the headline has case,
   * and not inside a longer catalogued name written at the same place -- by
   * id, never by name (rule 1), across every version the article has. The
   * team and competition links become exactly that set, so a link an older
   * rule made and this one would not is removed when the article is placed
   * again. Then the match: when exactly one fixture between the linked teams
   * kicks off within the window of the article's time, the article is about
   * it; two candidates link none; and only when a version's headline and
   * summary are about a match (`news_about_match`, T-1411, D-217): a
   * transfer story naming both clubs keeps its team links, not the match;
   * and never for youth football (`news_youth_article`, T-1996, D-476): a
   * "U21 | France 1-2 Italy" report is not the senior match's, and a youth
   * competition's report naming two clubs files the clubs, not their match.
   * Women's football files no men's team or competition at all
   * (`news_named_entities`), so it has no match to make.
   * Then, when `rule.persons` is on, the
   * persons of `PERSON_CANDIDATES`. Returns how many links the article has
   * afterwards. `db` is the pool for the news job, or the re-link job's own
   * connection inside a transaction it always rolls back (`probeLinks`,
   * T-1988), so both run these very statements. `strike` is the re-link's
   * only: team and competition links a person struck from its plan, taken
   * out after the names are linked, so the match and the persons are judged
   * without them exactly as the rule would judge them; the news job never
   * passes it.
   */
  async linkEntities(
    articleId: string,
    rule: LinkRule,
    db: Pick<Pool, 'query'> = this.pool,
    strike: readonly Pick<EntityLink, 'entity_type' | 'entity_id'>[] = [],
  ): Promise<number> {
    await db.query(
      `WITH named AS (SELECT * FROM news_named_entities($1::uuid, $2::int, false)),
       gone AS (
         DELETE FROM article_entity e
          WHERE e.article_id = $1 AND e.entity_type IN ('team', 'competition')
            AND NOT EXISTS (SELECT 1 FROM named n
                             WHERE n.entity_type = e.entity_type AND n.entity_id = e.entity_id)
       )
       INSERT INTO article_entity (article_id, entity_type, entity_id)
       SELECT $1::uuid, n.entity_type, n.entity_id FROM named n
       ON CONFLICT DO NOTHING`,
      [articleId, rule.minimumKeyLength],
    );
    if (strike.length > 0) {
      await db.query(
        `DELETE FROM article_entity e
          USING unnest($2::text[], $3::uuid[]) AS s(entity_type, entity_id)
          WHERE e.article_id = $1 AND e.entity_type = s.entity_type AND e.entity_id = s.entity_id`,
        [articleId, strike.map((l) => l.entity_type), strike.map((l) => l.entity_id)],
      );
    }
    await db.query(
      `WITH moment AS (
         SELECT COALESCE(
                  (SELECT min(published_at) FROM article_version WHERE article_id = a.id),
                  a.fetched_at) AS at
           FROM article a
          WHERE a.id = $1
       ),
       linked AS (
         SELECT entity_id AS team_id FROM article_entity WHERE article_id = $1 AND entity_type = 'team'
       ),
       candidate AS (
         SELECT f.id
           FROM fixture f, moment m
          WHERE f.kickoff_at BETWEEN m.at - $2::interval AND m.at + $2::interval
            AND (SELECT count(*)
                   FROM fixture_participant p JOIN linked l ON l.team_id = p.team_id
                  WHERE p.fixture_id = f.id) = 2
       ),
       chosen AS (
         SELECT id FROM candidate
          WHERE (SELECT count(*) FROM candidate) = 1 AND news_about_match($1)
            AND NOT news_youth_article($1)
       ),
       gone AS (
         DELETE FROM article_entity e
          WHERE e.article_id = $1 AND e.entity_type = 'fixture'
            AND e.entity_id NOT IN (SELECT id FROM chosen)
       )
       INSERT INTO article_entity (article_id, entity_type, entity_id)
       SELECT $1::uuid, 'fixture', id FROM chosen
       ON CONFLICT DO NOTHING`,
      [articleId, rule.fixtureWindow],
    );
    if (rule.persons) {
      await db.query(
        `${PERSON_CANDIDATES}
         INSERT INTO article_entity (article_id, entity_type, entity_id)
         SELECT DISTINCT $1::uuid, 'person', person_id FROM hit
         ON CONFLICT DO NOTHING`,
        [articleId, rule.minimumKeyLength],
      );
    }
    const { rows } = await db.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM article_entity WHERE article_id = $1`,
      [articleId],
    );
    return Number(rows[0]!.n);
  }

  /**
   * The persons the rule would link to an article, without writing anything:
   * what `linkEntities` inserts when persons are on, and what the precision
   * sample (`cli/person-link-sample.ts`) shows a person to check by hand.
   */
  async personCandidates(articleId: string, minimumKeyLength: number): Promise<PersonCandidate[]> {
    const { rows } = await this.pool.query<PersonCandidate>(
      `${PERSON_CANDIDATES}
       SELECT h.person_id, p.full_name AS name, h.key
         FROM hit h JOIN person p ON p.id = h.person_id
        ORDER BY h.key, h.person_id`,
      [articleId, minimumKeyLength],
    );
    return rows;
  }

  /**
   * A random sample of stored articles that link at least one team (the only
   * ones the person rule can speak about), each with its newest headline and
   * summary: the input of the precision check (D-126). Read-only.
   */
  async samplePersonArticles(
    size: number,
  ): Promise<{ id: string; headline: string; summary: string | null }[]> {
    const { rows } = await this.pool.query<{
      id: string;
      headline: string;
      summary: string | null;
    }>(
      `SELECT a.id, v.headline, v.summary
         FROM article a
         JOIN LATERAL (
           SELECT headline, summary FROM article_version
            WHERE article_id = a.id ORDER BY created_at DESC, version_number DESC LIMIT 1
         ) v ON TRUE
        WHERE EXISTS (SELECT 1 FROM article_entity e WHERE e.article_id = a.id AND e.entity_type = 'team')
        ORDER BY random()
        LIMIT $1`,
      [size],
    );
    return rows;
  }

  /**
   * The story another publisher's report of the same event already has, or
   * null. A candidate links exactly the same teams, comes from a different
   * source, and was published within the window. The headlines are compared
   * with every name and alias of the linked entities removed first: two
   * headlines that both say "Arsenal" and "Chelsea" look alike to a trigram
   * whether they report the same match or not, and the words left after the
   * names are what tells a duplicate from a different story.
   */
  async duplicateOf(
    articleId: string,
    rule: DuplicateRule,
  ): Promise<{ storyId: string; score: number } | null> {
    const { rows } = await this.pool.query<{ story_id: string; score: number }>(
      `WITH me AS (
         SELECT a.id, a.source_id, a.story_id,
                COALESCE((SELECT min(published_at) FROM article_version WHERE article_id = a.id),
                         a.fetched_at) AS at
           FROM article a
          WHERE a.id = $1
       ),
       my_teams AS (
         SELECT array_agg(entity_id ORDER BY entity_id) AS teams
           FROM article_entity
          WHERE article_id = $1 AND entity_type = 'team'
       ),
       near AS (
         SELECT b.id, b.story_id, b.at
           FROM (SELECT b.id, b.story_id, b.source_id,
                        COALESCE((SELECT min(published_at) FROM article_version WHERE article_id = b.id),
                                 b.fetched_at) AS at
                   FROM article b) b, me, my_teams
          WHERE my_teams.teams IS NOT NULL
            AND b.id <> me.id
            AND b.source_id <> me.source_id
            AND b.story_id <> me.story_id
            AND b.at BETWEEN me.at - $2::interval AND me.at + $2::interval
            AND (SELECT array_agg(entity_id ORDER BY entity_id)
                   FROM article_entity
                  WHERE article_id = b.id AND entity_type = 'team') = my_teams.teams
       ),
       involved AS (SELECT id FROM me UNION SELECT id FROM near),
       pattern AS (
         SELECT e.article_id, '\\m(' || string_agg(DISTINCT k.key, '|') || ')\\M' AS re
           FROM article_entity e
           JOIN involved i ON i.id = e.article_id
           JOIN LATERAL (
             SELECT ${KEY('t.name')} AS key FROM team t
              WHERE e.entity_type = 'team' AND t.id = e.entity_id
             UNION ALL
             SELECT ${KEY('c.name')} FROM competition c
              WHERE e.entity_type = 'competition' AND c.id = e.entity_id
             UNION ALL
             SELECT ${KEY('al.alias')} FROM entity_alias al
              WHERE al.entity_type = e.entity_type AND al.entity_id = e.entity_id
           ) k ON k.key <> ''
          GROUP BY e.article_id
       ),
       remainder AS (
         SELECT v.article_id,
                btrim(regexp_replace(
                  CASE WHEN p.re IS NULL THEN ${KEY('v.headline')}
                       ELSE regexp_replace(${KEY('v.headline')}, p.re, ' ', 'g') END,
                  '\\s+', ' ', 'g')) AS words
           FROM article_version v
           JOIN involved i ON i.id = v.article_id
           LEFT JOIN pattern p ON p.article_id = v.article_id
       )
       SELECT n.story_id, max(similarity(mine.words, theirs.words))::float8 AS score
         FROM near n
         JOIN remainder mine ON mine.article_id = $1
         JOIN remainder theirs ON theirs.article_id = n.id
        WHERE mine.words <> '' AND theirs.words <> ''
        GROUP BY n.id, n.story_id, n.at
       HAVING max(similarity(mine.words, theirs.words)) >= $3
        ORDER BY score DESC, n.at ASC
        LIMIT 1`,
      [articleId, rule.window, rule.threshold],
    );
    const hit = rows[0];
    return hit === undefined ? null : { storyId: hit.story_id, score: hit.score };
  }

  async storyOf(articleId: string): Promise<string> {
    const { rows } = await this.pool.query<{ story_id: string }>(
      `SELECT story_id FROM article WHERE id = $1`,
      [articleId],
    );
    return rows[0]!.story_id;
  }

  /**
   * Moves an article into a story, drops the story it leaves when that one is
   * now empty (moving any saves of it onto the target, T-842), and promotes the target's original -- one transaction, so no
   * reader sees a story with nothing in it or a cluster with no original.
   */
  async moveToStory(articleId: string, storyId: string): Promise<void> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query<{ story_id: string }>(
        `SELECT story_id FROM article WHERE id = $1 FOR UPDATE`,
        [articleId],
      );
      const from = rows[0]!.story_id;
      await client.query(`UPDATE article SET story_id = $2 WHERE id = $1`, [articleId, storyId]);
      // A member who saved the story being emptied keeps it, as the story it
      // joined (T-842); the delete below would otherwise take their row with it.
      await client.query(
        `INSERT INTO saved_article (user_id, story_id, article_id, source_id, saved_at)
         SELECT sa.user_id, $2, sa.article_id, sa.source_id, sa.saved_at
           FROM saved_article sa
          WHERE sa.story_id = $1
            AND NOT EXISTS (SELECT 1 FROM article WHERE story_id = $1)
         ON CONFLICT (user_id, story_id) DO NOTHING`,
        [from, storyId],
      );
      await client.query(
        `DELETE FROM story WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM article WHERE story_id = $1)`,
        [from],
      );
      await client.query(PROMOTE, [storyId]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /** Sets the story's original: the earliest published report, then the earliest fetched. */
  async promoteOriginal(storyId: string): Promise<void> {
    await this.pool.query(PROMOTE, [storyId]);
  }

  /**
   * The stored articles whose time -- first publication, else first fetch,
   * as the lists and the Following feed order them -- is in `[since, until)`,
   * by id: the re-link job's input (T-1988, D-474), keyed by UUID, never by
   * headline (rule 1). Read-only.
   */
  async articlesBetween(since: string, until: string): Promise<string[]> {
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT a.id
         FROM article a
        WHERE ${FIRST_AT('a')} >= $1::timestamptz AND ${FIRST_AT('a')} < $2::timestamptz
        ORDER BY a.id`,
      [since, until],
    );
    return rows.map((r) => r.id);
  }

  /**
   * What today's rule would change on one article, written nowhere (T-1988,
   * D-474): `linkEntities` itself -- the statements the news job runs, with
   * the rule it runs them with -- inside a transaction on a connection of its
   * own that is always rolled back, comparing the article's links before and
   * after. Nothing is committed, so no reader and no notification ever sees
   * the trial; there is no second copy of the rule to drift from the first.
   * It waits at most `PROBE_LOCK_TIMEOUT` behind the news job writing the
   * same article, and holds that article's links only while it runs. With
   * `strike` (rows a person struck from a plan), what the rule makes once
   * those are taken out: a match or a person that rested on a struck team is
   * then not among the links added.
   */
  async probeLinks(
    articleId: string,
    rule: LinkRule,
    strike: readonly Pick<EntityLink, 'entity_type' | 'entity_id'>[] = [],
  ): Promise<LinkProbe> {
    const client: PoolClient = await this.pool.connect();
    let broken = false;
    try {
      await client.query('BEGIN');
      try {
        await client.query(`SET LOCAL lock_timeout = '${PROBE_LOCK_TIMEOUT}'`);
        const before = (await client.query<EntityLink>(LINKS_OF, [[articleId]])).rows;
        await this.linkEntities(articleId, rule, client, strike);
        const after = (await client.query<EntityLink>(LINKS_OF, [[articleId]])).rows;
        return { before, added: minus(after, before), dropped: minus(before, after) };
      } finally {
        await client.query('ROLLBACK').catch((error: unknown) => {
          broken = true;
          throw error;
        });
      }
    } finally {
      client.release(broken);
    }
  }

  /**
   * Each article's time and headlines, for a person to read the plan: the
   * publisher's own newest headline, the words the rule linked from, and the
   * newest translation's beside it (T-1988). Read-only.
   */
  async articleHeads(ids: string[]): Promise<ArticleHead[]> {
    const { rows } = await this.pool.query<{
      id: string;
      at: Date;
      headline: string;
      translation: string | null;
    }>(
      `SELECT a.id, ${FIRST_AT('a')} AS at, v.headline,
              (SELECT t.headline FROM article_version t
                WHERE t.article_id = a.id AND t.origin = 'translation'
                ORDER BY t.created_at DESC, t.version_number DESC LIMIT 1) AS translation
         FROM article a
         JOIN LATERAL (
           SELECT headline FROM article_version
            WHERE article_id = a.id
            ORDER BY (origin = 'publisher') DESC, created_at DESC, version_number DESC LIMIT 1
         ) v ON TRUE
        WHERE a.id = ANY($1::uuid[])`,
      [ids],
    );
    return rows.map((r) => ({
      id: r.id,
      at: r.at.toISOString(),
      headline: r.headline,
      translation: r.translation,
    }));
  }

  /**
   * What the lists' football-only judgement (`notFootballOf`, D-429) reads of
   * each article, as they read it (T-1988): the publisher's own newest
   * headline and summary, the feed's categories, the source's feed and
   * whether a search brought it, the article's address, and the kinds of
   * ours its story is filed to now. Read-only.
   */
  async footballSignals(ids: string[]): Promise<Map<string, NewsItemSignals>> {
    const { rows } = await this.pool.query<{
      id: string;
      headline: string;
      summary: string | null;
      categories: string[] | null;
      feed_url: string | null;
      url: string | null;
      searched: boolean;
      filed_to: NewsItemSignals['filedTo'][number][] | null;
    }>(
      `SELECT a.id, v.headline, v.summary, a.url, src.feed_url,
              src.via_source_id IS NOT NULL AS searched,
              (SELECT array_agg(ac.category ORDER BY ac.position, ac.category)
                 FROM article_category ac WHERE ac.article_id = a.id) AS categories,
              (SELECT array_agg(DISTINCT e.entity_type)
                 FROM article m JOIN article_entity e ON e.article_id = m.id
                WHERE m.story_id = a.story_id) AS filed_to
         FROM article a
         JOIN news_source src ON src.id = a.source_id
         JOIN LATERAL (
           SELECT headline, summary FROM article_version
            WHERE article_id = a.id
            ORDER BY (origin = 'publisher') DESC, created_at DESC, version_number DESC LIMIT 1
         ) v ON TRUE
        WHERE a.id = ANY($1::uuid[])`,
      [ids],
    );
    return new Map(
      rows.map((r) => [
        r.id,
        {
          headline: r.headline,
          summary: r.summary,
          categories: r.categories ?? [],
          feedUrl: r.feed_url,
          url: r.url,
          searched: r.searched,
          filedTo: r.filed_to ?? [],
        },
      ]),
    );
  }

  /**
   * The name each linked entity is shown by -- a team's, a competition's, a
   * person's, a match's sides and day -- keyed `type/id`, for a person to
   * read; the link itself is the id (rule 1). Read-only.
   */
  async entityLabels(
    links: Pick<EntityLink, 'entity_type' | 'entity_id'>[],
  ): Promise<Map<string, string>> {
    const { rows } = await this.pool.query<{
      entity_type: string;
      entity_id: string;
      label: string | null;
    }>(
      `SELECT DISTINCT l.entity_type, l.entity_id,
              CASE l.entity_type
                WHEN 'team' THEN (SELECT name FROM team WHERE id = l.entity_id)
                WHEN 'competition' THEN (SELECT name FROM competition WHERE id = l.entity_id)
                WHEN 'person' THEN (SELECT full_name FROM person WHERE id = l.entity_id)
                WHEN 'fixture' THEN (
                  SELECT string_agg(t.name, ' v ' ORDER BY p.side DESC) || ', ' ||
                         to_char(min(f.kickoff_at) AT TIME ZONE 'UTC', 'YYYY-MM-DD')
                    FROM fixture f
                    JOIN fixture_participant p ON p.fixture_id = f.id
                    JOIN team t ON t.id = p.team_id
                   WHERE f.id = l.entity_id)
              END AS label
         FROM unnest($1::text[], $2::uuid[]) AS l(entity_type, entity_id)`,
      [links.map((l) => l.entity_type), links.map((l) => l.entity_id)],
    );
    return new Map(rows.map((r) => [`${r.entity_type}/${r.entity_id}`, r.label ?? '']));
  }

  /**
   * Adds links and records the run, in one transaction (T-1988, D-474, rule
   * 10): one `audit_log` row `news.relink` with the actor, the reason, the
   * counts of links on the articles before and after, and every link this
   * run added, by id, so each is traceable to the run. Links are only added
   * (`ON CONFLICT DO NOTHING`; one already there is not counted): nothing is
   * removed, and no article, version or story is touched, so every
   * publication time and story stays as it was. Returns the links added.
   */
  async addLinksAudited(
    actorId: string,
    reason: string,
    links: EntityLink[],
    details: Record<string, unknown>,
  ): Promise<{ added: EntityLink[]; auditId: string }> {
    const articles = [...new Set(links.map((l) => l.article_id))].sort();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const before = await client.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM article_entity WHERE article_id = ANY($1::uuid[])`,
        [articles],
      );
      const { rows } = await client.query<EntityLink>(
        `INSERT INTO article_entity (article_id, entity_type, entity_id)
         SELECT * FROM unnest($1::uuid[], $2::text[], $3::uuid[])
         ON CONFLICT DO NOTHING
         RETURNING article_id, entity_type, entity_id`,
        [
          links.map((l) => l.article_id),
          links.map((l) => l.entity_type),
          links.map((l) => l.entity_id),
        ],
      );
      const added = [...rows].sort((a, b) => linkKey(a).localeCompare(linkKey(b)));
      const linksBefore = Number(before.rows[0]!.n);
      const audit = await client.query<{ id: string }>(
        `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
         VALUES ($1, 'news.relink', 'news', 'article_entity', $2, $3::jsonb, $4::jsonb)
         RETURNING id`,
        [
          actorId,
          reason,
          JSON.stringify({ articles: articles.length, links: linksBefore }),
          JSON.stringify({
            ...details,
            articles: articles.length,
            links: linksBefore + added.length,
            added: added.length,
            added_links: added.map((l) => [l.article_id, l.entity_type, l.entity_id]),
          }),
        ],
      );
      await client.query('COMMIT');
      return { added, auditId: audit.rows[0]!.id };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * The women's and youth evidence of each article that has a team,
   * competition or match link (T-1996, D-476), keyed by id; an article with
   * neither evidence, or with no such link, is absent. The linker's own
   * functions, so the plan says what the rule reads. Read-only.
   */
  async linkEvidence(ids: string[]): Promise<Map<string, LinkEvidence>> {
    const { rows } = await this.pool.query<{ id: string; women: string[]; youth: string[] }>(
      `SELECT a.id, news_womens_evidence(a.id) AS women, news_youth_evidence(a.id) AS youth
         FROM article a
        WHERE a.id = ANY($1::uuid[])
          AND EXISTS (SELECT 1 FROM article_entity e
                       WHERE e.article_id = a.id AND e.entity_type IN ('team', 'competition', 'fixture'))`,
      [ids],
    );
    return new Map(
      rows
        .filter((r) => r.women.length > 0 || r.youth.length > 0)
        .map((r) => [r.id, { women: r.women, youth: r.youth }]),
    );
  }

  /**
   * The gender, kind and age group of each linked team and competition,
   * keyed `type/id` (T-1996): what the women's and youth rules refuse.
   * Read-only.
   */
  async entityClasses(
    links: Pick<EntityLink, 'entity_type' | 'entity_id'>[],
  ): Promise<Map<string, EntityClass>> {
    const wanted = links.filter((l) => l.entity_type === 'team' || l.entity_type === 'competition');
    if (wanted.length === 0) return new Map();
    const { rows } = await this.pool.query<
      EntityClass & { entity_type: string; entity_id: string }
    >(
      `SELECT l.entity_type, l.entity_id,
              COALESCE(t.gender, c.gender) AS gender, t.kind,
              COALESCE(t.age_group, c.age_group) AS age_group
         FROM (SELECT DISTINCT * FROM unnest($1::text[], $2::uuid[]) AS u(entity_type, entity_id)) l
         LEFT JOIN team t ON l.entity_type = 'team' AND t.id = l.entity_id
         LEFT JOIN competition c ON l.entity_type = 'competition' AND c.id = l.entity_id
        WHERE COALESCE(t.id, c.id) IS NOT NULL`,
      [wanted.map((l) => l.entity_type), wanted.map((l) => l.entity_id)],
    );
    return new Map(
      rows.map((r) => [
        `${r.entity_type}/${r.entity_id}`,
        { gender: r.gender, kind: r.kind, age_group: r.age_group },
      ]),
    );
  }

  /**
   * Removes links and records the run, in one transaction (T-1996, D-476,
   * rule 10): one `audit_log` row `news.unlink` with the actor, the reason,
   * and every link this run removed, by id, as the previous value
   * (`previous.removed_links`), with the counts of links on the articles
   * before and after. Only the rows given are deleted; no article, version,
   * story, category or other link is touched, and nothing is sent. Returns
   * the links removed (a row already gone is not counted).
   */
  async removeLinksAudited(
    actorId: string,
    reason: string,
    links: EntityLink[],
    details: Record<string, unknown>,
  ): Promise<{ removed: EntityLink[]; auditId: string }> {
    const articles = [...new Set(links.map((l) => l.article_id))].sort();
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const before = await client.query<{ n: string }>(
        `SELECT count(*)::text AS n FROM article_entity WHERE article_id = ANY($1::uuid[])`,
        [articles],
      );
      const { rows } = await client.query<EntityLink>(
        `DELETE FROM article_entity e
          USING unnest($1::uuid[], $2::text[], $3::uuid[]) AS r(article_id, entity_type, entity_id)
          WHERE e.article_id = r.article_id AND e.entity_type = r.entity_type
            AND e.entity_id = r.entity_id
         RETURNING e.article_id, e.entity_type, e.entity_id`,
        [
          links.map((l) => l.article_id),
          links.map((l) => l.entity_type),
          links.map((l) => l.entity_id),
        ],
      );
      const removed = [...rows].sort((a, b) => linkKey(a).localeCompare(linkKey(b)));
      const linksBefore = Number(before.rows[0]!.n);
      const audit = await client.query<{ id: string }>(
        `INSERT INTO audit_log (actor_id, action, target_type, target_id, reason, previous, next)
         VALUES ($1, 'news.unlink', 'news', 'article_entity', $2, $3::jsonb, $4::jsonb)
         RETURNING id`,
        [
          actorId,
          reason,
          JSON.stringify({
            articles: articles.length,
            links: linksBefore,
            removed_links: removed.map((l) => [l.article_id, l.entity_type, l.entity_id]),
          }),
          JSON.stringify({
            ...details,
            articles: articles.length,
            links: linksBefore - removed.length,
            removed: removed.length,
          }),
        ],
      );
      await client.query('COMMIT');
      return { removed, auditId: audit.rows[0]!.id };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}

/**
 * The original of a story is the report that came first (blueprint 3.3: "the
 * strongest original"), and first means published first, then fetched first
 * for the ones whose publisher gave no time. A story with one article is its
 * own original, so the column always answers.
 */
const PROMOTE = `
  UPDATE story s
     SET promoted_article_id = (
       SELECT a.id
         FROM article a
        WHERE a.story_id = s.id
        ORDER BY (SELECT min(published_at) FROM article_version WHERE article_id = a.id) ASC NULLS LAST,
                 a.fetched_at ASC, a.id ASC
        LIMIT 1)
   WHERE s.id = $1`;
