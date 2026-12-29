import { Inject, Injectable, Optional } from '@nestjs/common';
import {
  NEWS_CURSOR_MAX_WAITING,
  TRENDING_WEIGHTS,
  newsSourcesMixed,
  readNewsCursor,
  writeNewsCursor,
} from '@fmip/contracts';
import { hiddenHeadline, nonArticleKind, notFootballOf, stripPhotoCredit } from '@fmip/ingestion';
import type {
  NewsCursor,
  NewsEntity,
  NewsFilters,
  NewsImage,
  NewsImageLicence,
  NewsReport,
  NewsRights,
  NewsStoryCard,
  ReviewState,
  StoryLabelOrigin,
  StoryPage,
  StoryType,
  VersionOrigin,
} from '@fmip/contracts';
import { Pool } from 'pg';
import { PG_POOL } from '../../../database/database.module';
import { shownArticleSql } from '../../../database/shown-article';
import { MediaService } from '../../media/media.service';
import { SAME_HEADLINE } from '../news-clustering.service';
import { shownImageJoin } from './news-image-store';
import { SOURCE_MIX, type SourceRun, mixSources } from './source-mix';

/** The shown photo's columns, as every card query selects them (T-1322). */
interface ImageColumns {
  image_file_key: string | null;
  image_credit: string | null;
  image_licence: NewsImageLicence | null;
  image_licence_url: string | null;
  image_width: number | null;
  image_height: number | null;
}

/** Our own URL for a stored photo, and what a reader must see beside it (D-177). */
function imageOf(r: ImageColumns): NewsImage | null {
  if (
    r.image_file_key === null ||
    r.image_credit === null ||
    r.image_licence === null ||
    r.image_licence_url === null
  ) {
    return null;
  }
  return {
    url: `/media/${r.image_file_key}`,
    credit: r.image_credit,
    licence: r.image_licence,
    licence_url: r.image_licence_url,
    width: r.image_width,
    height: r.image_height,
  };
}

/** The ids a member follows, by type; what the following section is computed from. */
export interface Followed {
  teams: string[];
  competitions: string[];
  persons: string[];
}

/** One page of a section. */
export interface StoryPage_ {
  cards: NewsStoryCard[];
  /** The `at` of the last card when more exist beyond `limit`; the next page's `before`. */
  nextBefore: string | null;
}

interface CardRow extends ImageColumns {
  story_id: string;
  article_id: string;
  headline: string;
  summary: string | null;
  byline: string | null;
  language: string;
  origin: VersionOrigin;
  review_state: ReviewState | null;
  published_at: Date | null;
  fetched_at: Date;
  url: string;
  source_id: string;
  source_name: string;
  homepage_url: string;
  /** Whether the source is a publisher reached through a search (GNews), not its own feed. */
  searched: boolean;
  /** The source's feed address, for `notFootballOf`'s general sports feeds (T-1841). */
  feed_url: string | null;
  /** The feed's own categories of the shown article, in its order (T-1841). */
  categories: string[] | null;
  rights: NewsRights;
  other_reports: number;
  story_type: StoryType | null;
  type_origin: StoryLabelOrigin | null;
  labelled_at: Date | null;
  breaking_note: string | null;
  breaking_marked_at: Date | null;
  breaking_ends_at: Date | null;
  at: Date;
  /**
   * `at` to the microsecond, as ISO 8601 in UTC: the instant a mixed cursor's
   * boundary is written in and compared by (T-1816). Selected by `latest` only.
   */
  at_us?: string;
  participants: number | null;
  /** Trending only (T-1008); the other sections do not select it. */
  savers?: number | null;
  debate_selected_at: Date | null;
  debate_note: string | null;
}

interface EntityRow {
  story_id: string;
  entity_type: NewsEntity['entity_type'];
  entity_id: string;
  name: string | null;
  localised_name: string | null;
}

/**
 * The read side of news (T-143): a story as its promoted original, from a
 * publisher that still grants it, with only what the source's rights allow.
 *
 * Every section starts from the same card and differs in what it joins and
 * how it orders; the filters apply to the whole cluster (a story about a team
 * is a story any of whose reports links the team), so a filter never hides a
 * story because the original happened to name the club differently.
 *
 * Each read takes the reader's locale (D-178): a story shows the article
 * `story_shown_article()` picks for that reader, so a story whose only reports
 * come from sources shown to readers of their own language is left out for
 * every other reader. No locale (an internal caller) filters nothing.
 */
@Injectable()
export class PostgresNewsReadStore {
  /**
   * `media` names each linked team, competition and person's image (T-1613,
   * D-284). Optional so a spec can build the store from a pool alone; such a
   * store's entities carry no `media`, which the contract allows. Named by
   * `@Inject`, since a union type's metadata is `Object` and would resolve
   * to nothing.
   */
  constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    @Optional() @Inject(MediaService) private readonly media: MediaService | null = null,
  ) {}

  /** When the feeds were last read: the freshness a page carries (rule 4). */
  async lastFetchedAt(): Promise<string | null> {
    const { rows } = await this.pool.query<{ at: Date | null }>(
      `SELECT max(finished_at) AS at FROM news_fetch WHERE status IN ('succeeded', 'partial')`,
    );
    return rows[0]?.at?.toISOString() ?? null;
  }

  /**
   * With a type filter (T-1003, D-124): how many stories matching every other
   * filter have no current type, so a reader is told what the filter cannot
   * place rather than seeing a short list as the whole of it.
   */
  async untyped(filters: NewsFilters): Promise<number> {
    const q = new Query({ ...filters, type: null }, null);
    const { rows } = await this.pool.query<{ n: number }>(
      `${q.storyCard()} SELECT count(*)::int AS n FROM story_card sc WHERE sc.story_type IS NULL`,
      q.params,
    );
    return rows[0]?.n ?? 0;
  }

  /** Whether any report links any person yet (T-1006 writes them); a player filter needs one. */
  async anyPersonLinked(): Promise<boolean> {
    const { rows } = await this.pool.query<{ found: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM article_entity WHERE entity_type = 'person') AS found`,
    );
    return rows[0]?.found === true;
  }

  /** The windows `latest` reads through (T-1450); a subclass in a spec reads unbounded. */
  protected readonly newestWindows: readonly (string | null)[] = NEWEST_WINDOWS;

  /**
   * Newest first, by the publisher's time (else the fetch time); `before` pages back.
   *
   * T-1450: with no filter that narrows the stories, the section is read
   * through `newestWindows`, the last of them unbounded. A window that fills
   * the rows a page reads holds exactly the rows the unbounded read would
   * return (see `Query.recent`), so only a short window is ever read whole.
   *
   * T-1816 (D-411): for every reader but a Persian one the sources are mixed
   * (`mixSources`), and `before` is a `NewsCursor`. A mixed cursor's page
   * reads below its boundary -- through the millisecond of the story it names,
   * leaving that story out -- and reads the stories it says are waiting by id,
   * wherever they now stand; the two together are every story not yet shown.
   * A Persian reader handed a mixed cursor reads the same rows in the plain
   * order, so nothing it names is lost either.
   */
  async latest(
    filters: NewsFilters,
    locale: string | null,
    before: string | null,
    limit: number,
  ): Promise<StoryPage_> {
    const cursor = before === null ? null : readNewsCursor(before);
    if (before !== null && cursor === null) throw new Error(`Not a news cursor: ${before}`);
    const mixed = newsSourcesMixed(locale);
    // Mixed, the read reaches past the page by what a place can reach for.
    const fetch = mixed ? fetchSize(limit) + SOURCE_MIX.lookahead : fetchSize(limit);
    const windows = new Query(filters, locale).narrowed ? [null] : this.newestWindows;
    for (const window of windows) {
      const q = new Query(filters, locale);
      // A plain cursor reads before its instant. A mixed one is a keyset in the
      // list's own order -- older, or as old with a higher id -- to the
      // microsecond, so stories that share an instant are neither read twice
      // nor skipped (review of PR #885, R2-1).
      let after = '';
      if (cursor !== null) {
        const at = `${q.param(cursor.at)}::timestamptz`;
        after =
          cursor.shown === null
            ? `AND sc.at < ${at}`
            : `AND (sc.at < ${at} OR (sc.at = ${at} AND sc.story_id > ${q.param(cursor.shown)}::uuid))`;
      }
      if (window !== null) {
        q.recent(cursor === null ? 'now()' : `${q.param(cursor.at)}::timestamptz`, window);
      }
      const rows = await this.rows(
        q,
        `SELECT sc.*, NULL::int AS participants, NULL::timestamptz AS debate_selected_at, NULL::text AS debate_note,
                to_char(sc.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at_us
           FROM story_card sc
          WHERE TRUE ${after}
          ORDER BY sc.at DESC, sc.story_id
          LIMIT ${q.param(fetch)}`,
      );
      if (window === null || rows.length === fetch) {
        const waiting = await this.waiting(filters, locale, cursor?.waiting ?? []);
        if (!mixed && waiting.length === 0) return this.finish(q, rows, limit, true);
        return this.finishMixed(q, inOrder([...waiting, ...rows]), rows.length === fetch, {
          run: mixed ? (cursor?.run ?? null) : null,
          limit,
          mixed,
          boundary: cursor?.shown == null ? null : { at_us: cursor.at, story_id: cursor.shown },
        });
      }
    }
    // `newestWindows` ends unbounded, so the loop has returned.
    return { cards: [], nextBefore: null };
  }

  /**
   * The stories a mixed cursor says are waiting (T-1816), read by id under
   * the same filters and the reader's locale, wherever they now stand. One
   * merged away or no longer listed is simply not there.
   */
  private async waiting(
    filters: NewsFilters,
    locale: string | null,
    ids: readonly string[],
  ): Promise<CardRow[]> {
    if (ids.length === 0) return [];
    const q = new Query(filters, locale);
    const list = q.param(ids);
    q.pick(`s0.id = ANY(${list}::uuid[])`);
    return this.rows(
      q,
      `SELECT sc.*, NULL::int AS participants, NULL::timestamptz AS debate_selected_at, NULL::text AS debate_note,
              to_char(sc.at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS at_us
         FROM story_card sc
        WHERE sc.story_id = ANY(${list}::uuid[])`,
    );
  }

  /**
   * `finish` for a mixed latest page (T-1816, D-411): `rows` are the waiting
   * stories and the rows below the boundary, in the list's order; the page is
   * `mixSources` over those listed (the plain order for a Persian reader).
   * The next cursor's boundary is the oldest story shown -- or this page's own
   * boundary when every card came from above it (the waiting stories): a
   * boundary never moves up, or what lies between would be read again -- and
   * every listed story above it not shown is waiting, so the next page holds
   * exactly what this one did not show: a story that waited, moved or whose
   * neighbours were merged away is read wherever it stands. When every row
   * read was left out (not an article, a copy, ...) and more were there, the
   * next page goes on below the last row read. Should more stories wait than
   * a cursor may carry (`NEWS_CURSOR_MAX_WAITING`; a place's reach keeps it to
   * 49), the boundary moves up to the last one carried: those past it are
   * read below it, and a few shown cards may show again -- none is lost.
   */
  private async finishMixed(
    q: Query,
    rows: CardRow[],
    full: boolean,
    page: {
      run: SourceRun | null;
      limit: number;
      mixed: boolean;
      boundary: Key | null;
    },
  ): Promise<StoryPage_> {
    const { listed, entities } = await this.listed(q, rows);
    const composed = page.mixed
      ? mixSources(listed, page.limit, page.run, {
          // The cursor's waiting stories lead the rows, above its boundary.
          ahead:
            page.boundary === null
              ? 0
              : listed.filter((r) => before(keyOf(r), page.boundary!)).length,
          max: NEWS_CURSOR_MAX_WAITING,
        })
      : { cards: listed.slice(0, page.limit), run: null };
    const shown = composed.cards;
    const cards = shown.map((r) => this.card(r, entities.get(r.story_id) ?? [], q.windowHours));
    const taken = new Set(shown.map((r) => r.story_id));
    const left = listed.filter((r) => !taken.has(r.story_id));
    if (left.length === 0 && !full) return { cards, nextBefore: null };
    const oldest = [...shown.map(keyOf), ...(page.boundary === null ? [] : [page.boundary])].reduce<
      Key | undefined
    >((o, r) => (o === undefined || before(o, r) ? r : o), undefined);
    const last = rows[rows.length - 1];
    let boundary = shown.length > 0 ? oldest : last === undefined ? undefined : keyOf(last);
    if (boundary === undefined) return { cards, nextBefore: null };
    const above = boundary;
    let waiting = left.filter((r) => before(keyOf(r), above));
    if (waiting.length > NEWS_CURSOR_MAX_WAITING) {
      waiting = waiting.slice(0, NEWS_CURSOR_MAX_WAITING);
      boundary = keyOf(waiting[waiting.length - 1]!);
    }
    const cursor: NewsCursor = {
      at: boundary.at_us,
      shown: boundary.story_id,
      run: composed.run,
      waiting: waiting.map((r) => r.story_id),
    };
    return { cards, nextBefore: writeNewsCursor(cursor) };
  }

  /**
   * Stories discussed or saved inside the window (T-1008, D-128), ranked by
   * `TRENDING_WEIGHTS`: distinct members on the public panel of the story's
   * matches -- a post or a reaction, each member once -- and distinct members
   * who saved the story. A save moved onto a story by a cluster merge is one
   * row per member (`saved_article`'s key), so it counts once, at the time it
   * was first saved. Views and shares are not measured and are not pretended
   * (rule 3, N-3). Members are people here: what the robots save or write moves
   * no story (D-658).
   */
  async trending(
    filters: NewsFilters,
    locale: string | null,
    windowHours: number,
    limit: number,
  ): Promise<StoryPage_> {
    const q = new Query(filters, locale);
    q.windowHours = windowHours;
    const window = q.param(`${windowHours} hours`);
    const discussionWeight = q.param(TRENDING_WEIGHTS.discussion);
    const saveWeight = q.param(TRENDING_WEIGHTS.saves);
    // T-1450: only a story saved, or about a match discussed, inside the window can rank.
    q.pick(`s0.id IN (
      SELECT sa.story_id FROM saved_article sa JOIN person_account pa ON pa.id = sa.user_id
       WHERE sa.saved_at >= now() - ${window}::interval
      UNION
      SELECT m.story_id
        FROM article m
        JOIN article_entity e ON e.article_id = m.id AND e.entity_type = 'fixture'
        JOIN (
          SELECT p.fixture_id, p.author_id AS user_id, p.created_at
            FROM panel_post p WHERE p.removed_at IS NULL
          UNION ALL
          SELECT p.fixture_id, r.user_id, r.created_at
            FROM panel_reaction r JOIN panel_post p ON p.id = r.post_id
           WHERE p.removed_at IS NULL
        ) u ON u.fixture_id = e.entity_id AND u.created_at >= now() - ${window}::interval
        JOIN person_account pa ON pa.id = u.user_id)`);
    return this.page(
      q,
      `, discussed AS (
         SELECT m.story_id, count(DISTINCT u.user_id)::int AS participants
           FROM story_card sc
           JOIN article m ON m.story_id = sc.story_id
           JOIN article_entity e ON e.article_id = m.id AND e.entity_type = 'fixture'
           JOIN (
             SELECT p.fixture_id, p.author_id AS user_id, p.created_at
               FROM panel_post p
              WHERE p.removed_at IS NULL
             UNION ALL
             SELECT p.fixture_id, r.user_id, r.created_at
               FROM panel_reaction r
               JOIN panel_post p ON p.id = r.post_id
              WHERE p.removed_at IS NULL
           ) u ON u.fixture_id = e.entity_id AND u.created_at >= now() - ${window}::interval
           JOIN person_account pa ON pa.id = u.user_id
          GROUP BY m.story_id
       ),
       saved AS (
         SELECT sa.story_id, count(DISTINCT sa.user_id)::int AS savers
           FROM saved_article sa
           JOIN person_account pa ON pa.id = sa.user_id
           JOIN story_card sc ON sc.story_id = sa.story_id
          WHERE sa.saved_at >= now() - ${window}::interval
          GROUP BY sa.story_id
       ),
       signal AS (
         SELECT COALESCE(d.story_id, s.story_id) AS story_id,
                COALESCE(d.participants, 0) AS participants,
                COALESCE(s.savers, 0) AS savers
           FROM discussed d
           FULL JOIN saved s ON s.story_id = d.story_id
       )
       SELECT sc.*, sg.participants, sg.savers, NULL::timestamptz AS debate_selected_at, NULL::text AS debate_note
         FROM story_card sc
         JOIN signal sg ON sg.story_id = sc.story_id
        ORDER BY sg.participants * ${discussionWeight}::int + sg.savers * ${saveWeight}::int DESC,
                 sc.at DESC, sc.story_id
        LIMIT ${q.fetch(limit)}`,
      limit,
      false,
    );
  }

  /**
   * The stories marked breaking now (T-1004, D-125), newest mark first. The
   * window is read here, against `now()`, so an expired mark is gone at the
   * next render rather than at the next job.
   */
  async breaking(locale: string | null, limit: number): Promise<StoryPage_> {
    const q = new Query(NO_FILTERS, locale);
    q.pick(
      `s0.id IN (SELECT story_id FROM story_breaking WHERE cleared_at IS NULL AND ends_at > now())`,
    );
    return this.page(
      q,
      `SELECT sc.*, NULL::int AS participants, NULL::timestamptz AS debate_selected_at, NULL::text AS debate_note
         FROM story_card sc
        WHERE sc.breaking_ends_at IS NOT NULL
        ORDER BY sc.breaking_marked_at DESC, sc.story_id
        LIMIT ${q.fetch(limit)}`,
      limit,
      false,
    );
  }

  /** What editors selected and have not cleared, newest selection first. */
  async debate(filters: NewsFilters, locale: string | null, limit: number): Promise<StoryPage_> {
    const q = new Query(filters, locale);
    q.pick(`s0.id IN (SELECT story_id FROM story_debate WHERE cleared_at IS NULL)`);
    return this.page(
      q,
      `SELECT sc.*, NULL::int AS participants, d.selected_at AS debate_selected_at, d.note AS debate_note
         FROM story_card sc
         JOIN story_debate d ON d.story_id = sc.story_id AND d.cleared_at IS NULL
        ORDER BY d.selected_at DESC, sc.story_id
        LIMIT ${q.fetch(limit)}`,
      limit,
      false,
    );
  }

  /** Stories any of whose reports links something the member follows, newest first. */
  async following(
    filters: NewsFilters,
    locale: string | null,
    followed: Followed,
    before: string | null,
    limit: number,
  ): Promise<StoryPage_> {
    const q = new Query(filters, locale);
    const cursor = before === null ? '' : `AND sc.at < ${q.param(before)}::timestamptz`;
    const teams = q.param(followed.teams);
    const competitions = q.param(followed.competitions);
    const persons = q.param(followed.persons);
    q.pick(`s0.id IN (SELECT m.story_id FROM article m JOIN article_entity e ON e.article_id = m.id
       WHERE (e.entity_type = 'team' AND e.entity_id = ANY(${teams}::uuid[]))
          OR (e.entity_type = 'competition' AND e.entity_id = ANY(${competitions}::uuid[]))
          OR (e.entity_type = 'person' AND e.entity_id = ANY(${persons}::uuid[])))`);
    return this.page(
      q,
      `SELECT sc.*, NULL::int AS participants, NULL::timestamptz AS debate_selected_at, NULL::text AS debate_note
         FROM story_card sc
        WHERE EXISTS (
                SELECT 1
                  FROM article m
                  JOIN article_entity e ON e.article_id = m.id
                 WHERE m.story_id = sc.story_id
                   AND ((e.entity_type = 'team' AND e.entity_id = ANY(${teams}::uuid[]))
                     OR (e.entity_type = 'competition' AND e.entity_id = ANY(${competitions}::uuid[]))
                     OR (e.entity_type = 'person' AND e.entity_id = ANY(${persons}::uuid[]))))
          ${cursor}
        ORDER BY sc.at DESC, sc.story_id
        LIMIT ${q.fetch(limit)}`,
      limit,
      true,
    );
  }

  /**
   * The story page (T-144): the promoted original in the language asked for
   * when it has one, else the source's own; its languages, corrections and
   * the other publishers' reports. Null when the story does not exist or its
   * original's publisher has been dropped (D-061). For a reader (`locale`
   * given) the original is the story's article that reader is shown (D-178):
   * the promoted one unless its source is shown only to readers of its own
   * language, then the newest visible report; null when no report is
   * visible, so the page answers as for a missing story. The other reports
   * leave out the ones the reader is not shown.
   */
  async story(
    storyId: string,
    locale: string | null,
    language: string | null,
  ): Promise<StoryPage | null> {
    const version = (alias: string, sourceLanguage: string) => `
      SELECT id, headline, summary, body, byline, language, published_at, created_at,
             origin, review_state
        FROM article_version
       WHERE article_id = ${alias}.id
       ORDER BY COALESCE(language = $2::text, FALSE) DESC,
                (language = ${sourceLanguage}) DESC,
                created_at DESC, version_number DESC
       LIMIT 1`;
    const { rows } = await this.pool.query<
      CardRow & { body: string | null; created_at: Date; source_language: string }
    >(
      `SELECT s.id AS story_id, a.id AS article_id, a.url, a.fetched_at,
              src.id AS source_id, src.name AS source_name, src.homepage_url, src.rights,
              src.language AS source_language,
              v.headline, v.summary, v.body, v.byline, v.language, v.published_at, v.created_at,
              v.origin, v.review_state,
              COALESCE((SELECT min(published_at) FROM article_version WHERE article_id = a.id),
                       a.fetched_at) AS at,
              (SELECT count(*)::int - 1 FROM article m JOIN news_source ms ON ms.id = m.source_id
                WHERE m.story_id = s.id
                  AND news_visible_to(ms.same_language_only, ms.language, $3::text)) AS other_reports,
              lb.story_type, lb.origin AS type_origin, lb.created_at AS labelled_at,
              br.note AS breaking_note, br.marked_at AS breaking_marked_at,
              br.ends_at AS breaking_ends_at,
              img.file_key AS image_file_key, img.credit AS image_credit,
             img.licence AS image_licence, img.licence_url AS image_licence_url,
             img.width AS image_width, img.height AS image_height,
              NULL::int AS participants,
              d.selected_at AS debate_selected_at, d.note AS debate_note
         FROM story s
         JOIN article a ON a.id = story_shown_article(s.id, s.promoted_article_id, $3::text)
         JOIN news_source src ON src.id = a.source_id AND src.dropped_at IS NULL
         JOIN LATERAL (${version('a', 'src.language')}) v ON TRUE
         ${shownImageJoin('a')}
         LEFT JOIN story_debate d ON d.story_id = s.id AND d.cleared_at IS NULL
         LEFT JOIN story_label lb ON lb.story_id = s.id AND lb.superseded_at IS NULL
         LEFT JOIN LATERAL (SELECT note, marked_at, ends_at FROM story_breaking b
                     WHERE b.story_id = s.id AND b.cleared_at IS NULL AND b.ends_at > now()
                     ORDER BY b.marked_at DESC LIMIT 1) br ON TRUE
        WHERE s.id = $1`,
      [storyId, language, locale],
    );
    const r = rows[0];
    if (r === undefined) return null;

    const [entities, versions, corrections, reports, lastUpdatedAt] = await Promise.all([
      this.entities([storyId], locale),
      this.pool.query<{
        language: string;
        version_number: number;
        updated_at: Date;
        origin: VersionOrigin;
        review_state: ReviewState | null;
      }>(
        `SELECT DISTINCT ON (language)
                language, version_number, created_at AS updated_at, origin, review_state
           FROM article_version
          WHERE article_id = $1
          ORDER BY language, version_number DESC, created_at DESC`,
        [r.article_id],
      ),
      this.pool.query<{ note: string; noted_at: Date }>(
        `SELECT note, noted_at FROM article_correction WHERE article_id = $1 ORDER BY noted_at DESC`,
        [r.article_id],
      ),
      this.pool.query<
        {
          article_id: string;
          url: string;
          source_id: string;
          source_name: string;
          homepage_url: string;
          rights: NewsRights;
          headline: string;
          summary: string | null;
          byline: string | null;
          language: string;
          published_at: Date | null;
        } & ImageColumns
      >(
        `SELECT a.id AS article_id, a.url,
                src.id AS source_id, src.name AS source_name, src.homepage_url, src.rights,
                v.headline, v.summary, v.byline, v.language, v.published_at,
                img.file_key AS image_file_key, img.credit AS image_credit,
             img.licence AS image_licence, img.licence_url AS image_licence_url,
             img.width AS image_width, img.height AS image_height
           FROM article a
           JOIN news_source src ON src.id = a.source_id AND src.dropped_at IS NULL
           JOIN LATERAL (${version('a', 'src.language')}) v ON TRUE
           ${shownImageJoin('a')}
          WHERE a.story_id = $1 AND a.id <> $3
            AND news_visible_to(src.same_language_only, src.language, $4::text)
          ORDER BY COALESCE(v.published_at, a.fetched_at) DESC, a.id`,
        [storyId, language, r.article_id, locale],
      ),
      this.lastFetchedAt(),
    ]);

    const granted = r.rights === 'full_text' && r.body !== null;
    return {
      story: this.card(r, entities.get(storyId) ?? [], null),
      updated_at: r.created_at.toISOString(),
      versions: versions.rows.map((v) => ({
        language: v.language,
        version_number: v.version_number,
        updated_at: v.updated_at.toISOString(),
        origin: v.origin,
        review_state: v.review_state,
      })),
      body: granted
        ? { coverage: 'available', last_updated_at: r.created_at.toISOString(), data: r.body }
        : { coverage: 'not_supplied', last_updated_at: null, data: null },
      corrections: corrections.rows.map((c) => ({
        note: c.note,
        noted_at: c.noted_at.toISOString(),
      })),
      reports: reports.rows.map((p): NewsReport => ({
        article_id: p.article_id,
        headline: p.headline,
        summary: stripPhotoCredit(p.summary),
        byline: p.byline,
        language: p.language,
        published_at: p.published_at?.toISOString() ?? null,
        url: p.url,
        source: {
          id: p.source_id,
          name: p.source_name,
          homepage_url: p.homepage_url,
          rights: p.rights,
        },
        image: imageOf(p),
      })),
      last_updated_at: lastUpdatedAt,
    };
  }

  /**
   * Related news for one match (blueprint 4.2, T-145): stories any of whose
   * reports link the match itself or either side, inside a window around the
   * kick-off -- a week before, three days after -- so the list is current
   * rather than a club's whole archive. Reports about the match come first,
   * then reports about one of its sides, each group newest first. `null` when
   * the id is not a match.
   */
  async forFixture(
    fixtureId: string,
    locale: string | null,
    limit: number,
  ): Promise<{ window: { since: Date; until: Date }; page: StoryPage_ } | null> {
    const fixture = await this.pool.query<{ kickoff_at: Date; teams: string[] | null }>(
      `SELECT f.kickoff_at, array_remove(array_agg(p.team_id), NULL) AS teams
         FROM fixture f
         LEFT JOIN fixture_participant p ON p.fixture_id = f.id
        WHERE f.id = $1
        GROUP BY f.id`,
      [fixtureId],
    );
    const found = fixture.rows[0];
    if (found === undefined) return null;
    const since = new Date(found.kickoff_at.getTime() - 7 * 24 * 60 * 60 * 1000);
    const until = new Date(found.kickoff_at.getTime() + 3 * 24 * 60 * 60 * 1000);
    const q = new Query(NO_FILTERS, locale);
    const match = q.param(fixtureId);
    const teams = q.param(found.teams ?? []);
    const from = q.param(since.toISOString());
    const to = q.param(until.toISOString());
    q.pick(`s0.id IN (SELECT m.story_id FROM article m JOIN article_entity e ON e.article_id = m.id
       WHERE (e.entity_type = 'fixture' AND e.entity_id = ${match}::uuid)
          OR (e.entity_type = 'team' AND e.entity_id = ANY(${teams}::uuid[])))`);
    q.reportedSince(`${from}::timestamptz`);
    const page = await this.page(
      q,
      `SELECT sc.*, NULL::int AS participants, NULL::timestamptz AS debate_selected_at, NULL::text AS debate_note,
              EXISTS (SELECT 1 FROM article m JOIN article_entity e ON e.article_id = m.id
                       WHERE m.story_id = sc.story_id
                         AND e.entity_type = 'fixture' AND e.entity_id = ${match}::uuid) AS about_match
         FROM story_card sc
        WHERE sc.at BETWEEN ${from}::timestamptz AND ${to}::timestamptz
          AND EXISTS (SELECT 1 FROM article m JOIN article_entity e ON e.article_id = m.id
                       WHERE m.story_id = sc.story_id
                         AND ((e.entity_type = 'fixture' AND e.entity_id = ${match}::uuid)
                           OR (e.entity_type = 'team' AND e.entity_id = ANY(${teams}::uuid[]))))
        ORDER BY about_match DESC, sc.at DESC, sc.story_id
        LIMIT ${q.fetch(limit)}`,
      limit,
      true,
    );
    return { window: { since, until }, page };
  }

  /**
   * Whether a team or competition exists (T-944), so its news answers 404
   * for an id that is neither rather than an empty list about nothing.
   */
  async entityExists(type: 'team' | 'competition' | 'person', id: string): Promise<boolean> {
    const table = type === 'team' ? 'team' : type === 'competition' ? 'competition' : 'person';
    const { rows } = await this.pool.query<{ found: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM ${table} WHERE id = $1) AS found`,
      [id],
    );
    return rows[0]?.found === true;
  }

  /**
   * The person an id now stands for: the survivor when the id is a merged-away
   * duplicate (a tombstone, T-1865a, D-446 point 7, D-453), else the id. The
   * merge moved the tombstone's story links to the survivor, so reading the
   * tombstone's own would list nothing under the survivor's name (rule 3).
   */
  async personNow(id: string): Promise<string> {
    const { rows } = await this.pool.query<{ id: string }>(
      `SELECT coalesce(person_merged_into($1::uuid), $1::uuid) AS id`,
      [id],
    );
    return rows[0]?.id ?? id;
  }

  /**
   * A player's related news (T-1007, D-127): stories any of whose reports
   * link the person, newest first, the latest section's cards.
   */
  async forPerson(personId: string, locale: string | null, limit: number): Promise<StoryPage_> {
    const q = new Query(
      {
        country: null,
        competition: null,
        team: null,
        language: null,
        type: null,
        player: null,
        from: null,
        to: null,
        time_zone: 'UTC',
      },
      locale,
    );
    const person = q.param(personId);
    q.pick(`s0.id IN (SELECT m.story_id FROM article m JOIN article_entity e ON e.article_id = m.id
       WHERE e.entity_type = 'person' AND e.entity_id = ${person}::uuid)`);
    return this.page(
      q,
      `SELECT sc.*, NULL::int AS participants, NULL::timestamptz AS debate_selected_at, NULL::text AS debate_note
         FROM story_card sc
        WHERE EXISTS (SELECT 1 FROM article m JOIN article_entity e ON e.article_id = m.id
                       WHERE m.story_id = sc.story_id
                         AND e.entity_type = 'person' AND e.entity_id = ${person}::uuid)
        ORDER BY sc.at DESC, sc.story_id
        LIMIT ${q.fetch(limit)}`,
      limit,
      true,
    );
  }

  /**
   * One section's page. The section read more rows than it shows (`fetch`);
   * those that are not to be listed go first (T-1396, D-211): an item whose
   * own headline says it is not an article (`nonArticleKind`, the job's rule,
   * for what was stored before the job applied it), an item a search brought
   * whose own words name another code of football (`otherCodeOf`, T-1400,
   * D-215), or a publisher's feed item that does and is filed to none of ours
   * (T-1619, D-290) -- with the publisher's own section, a general sports
   * feed's need for football's words, and the rest of `notFootballOf` (T-1841,
   * D-429) -- a headline on the named list of those not shown
   * (`hiddenHeadline`, T-1818, D-413: applied here only, nothing deleted),
   * and a story whose report
   * an earlier story already carries (`copies`). `paged` sections say where
   * the next page begins: after the last card shown, or, when every row past
   * it was left out, after the last row read.
   */
  private async page(q: Query, select: string, limit: number, paged: boolean): Promise<StoryPage_> {
    return this.finish(q, await this.rows(q, select), limit, paged);
  }

  /** The rows a section's select reads over the card. */
  private async rows(q: Query, select: string): Promise<CardRow[]> {
    const { rows } = await this.pool.query<CardRow>(`${q.storyCard()} ${select}`, q.params);
    return rows;
  }

  /** `page` on rows already read. */
  private async finish(
    q: Query,
    rows: CardRow[],
    limit: number,
    paged: boolean,
  ): Promise<StoryPage_> {
    const { listed, entities } = await this.listed(q, rows);
    const shown = listed.slice(0, limit);
    const read = rows.length === fetchSize(limit);
    const cards = shown.map((r) => this.card(r, entities.get(r.story_id) ?? [], q.windowHours));
    const more = paged && (listed.length > limit || read);
    const last = listed.length > limit ? shown[shown.length - 1] : rows[rows.length - 1];
    return { cards, nextBefore: more && last !== undefined ? last.at.toISOString() : null };
  }

  /** The rows a section lists, in their order (see `page`), and every row's entities. */
  private async listed(
    q: Query,
    rows: CardRow[],
  ): Promise<{ listed: CardRow[]; entities: Map<string, NewsEntity[]> }> {
    const copies = await this.copies(rows, q.locale);
    // Read before the filter: an item from a publisher's own feed that names
    // another sport is left out only when it is filed to none of ours (T-1619, D-290).
    const entities = await this.entities(
      rows.map((r) => r.story_id),
      q.locale,
    );
    // T-1841 (D-429): every football-only judgement in one pure function --
    // another sport's event (T-1833), section, words (D-290) or a general
    // sports feed's item that says no football.
    const football = (r: CardRow): boolean =>
      notFootballOf({
        headline: r.headline,
        summary: r.summary,
        categories: r.categories ?? [],
        feedUrl: r.feed_url,
        url: r.url,
        searched: r.searched,
        filedTo: (entities.get(r.story_id) ?? []).map((e) => e.entity_type),
      }) === null;
    const listed = rows.filter(
      (r) =>
        nonArticleKind(r.headline) === null &&
        hiddenHeadline(r.headline) === null &&
        football(r) &&
        !copies.has(r.story_id),
    );
    return { listed, entities };
  }

  /**
   * The stories among `rows` whose report an earlier story already carries
   * (T-1396, D-211, `SAME_HEADLINE`): a version with the same headline,
   * folded, from a carried source this reader is shown, first published
   * before it within the window, with a summary that agrees. A syndicated
   * copy, or a page stored twice before the job compared them, is listed
   * once: the earlier report stays.
   */
  private async copies(rows: CardRow[], locale: string | null): Promise<Set<string>> {
    if (rows.length === 0) return new Set();
    // T-1457: the rows' keys are computed once, and each is looked up through
    // the index on `news_text_key(headline)`, one row at a time (the LATERAL
    // with LIMIT). Left to itself the planner, misjudging how many sources a
    // reader is shown, hashed every visible version's key instead: 1.5-1.8 s
    // for an English reader on 18,000 versions.
    const { rows: hit } = await this.pool.query<{ story_id: string }>(
      `WITH c AS MATERIALIZED (
         SELECT story_id, news_text_key(headline) AS key, summary, at
           FROM unnest($1::uuid[], $2::text[], $3::text[], $4::timestamptz[]) AS u(story_id, headline, summary, at))
       SELECT c.story_id
         FROM c
         JOIN LATERAL (
                SELECT 1
                  FROM article_version tv
                  JOIN article ta ON ta.id = tv.article_id
                  JOIN news_source ts ON ts.id = ta.source_id AND ts.dropped_at IS NULL
                 WHERE news_text_key(tv.headline) = c.key
                   AND ta.story_id <> c.story_id
                   AND news_visible_to(ts.same_language_only, ts.language, $5::text)
                   AND (tv.summary IS NULL OR c.summary IS NULL
                        OR similarity(news_text_key(tv.summary), news_text_key(c.summary)) >= $6::float8)
                   AND (COALESCE((SELECT min(published_at) FROM article_version WHERE article_id = ta.id),
                                 ta.fetched_at), ta.story_id)
                       < (c.at, c.story_id)
                   AND COALESCE((SELECT min(published_at) FROM article_version WHERE article_id = ta.id),
                                ta.fetched_at) >= c.at - $7::interval
                 LIMIT 1) earlier ON TRUE
        WHERE c.key <> ''`,
      [
        rows.map((r) => r.story_id),
        rows.map((r) => r.headline),
        rows.map((r) => r.summary),
        rows.map((r) => r.at.toISOString()),
        locale,
        SAME_HEADLINE.summaryAgreement,
        SAME_HEADLINE.window,
      ],
    );
    return new Set(hit.map((r) => r.story_id));
  }

  private card(r: CardRow, entities: NewsEntity[], windowHours: number | null): NewsStoryCard {
    return {
      story_id: r.story_id,
      article_id: r.article_id,
      headline: r.headline,
      summary: stripPhotoCredit(r.summary), // stored before T-1797 too: cleaned as read, no rewrite
      byline: r.byline,
      language: r.language,
      origin: r.origin,
      review_state: r.review_state,
      published_at: r.published_at?.toISOString() ?? null,
      fetched_at: r.fetched_at.toISOString(),
      url: r.url,
      source: {
        id: r.source_id,
        name: r.source_name,
        homepage_url: r.homepage_url,
        rights: r.rights,
      },
      entities,
      other_reports: r.other_reports,
      type:
        r.story_type === null || r.type_origin === null || r.labelled_at === null
          ? { coverage: 'not_supplied', last_updated_at: null, data: null }
          : {
              coverage: 'available',
              last_updated_at: r.labelled_at.toISOString(),
              data: { type: r.story_type, origin: r.type_origin },
            },
      discussion:
        r.participants === null
          ? null
          : {
              participants: r.participants,
              savers: r.savers ?? 0,
              window_hours: windowHours ?? 0,
            },
      debate:
        r.debate_selected_at === null || r.debate_note === null
          ? null
          : { selected_at: r.debate_selected_at.toISOString(), note: r.debate_note },
      breaking:
        r.breaking_note === null || r.breaking_marked_at === null || r.breaking_ends_at === null
          ? null
          : {
              note: r.breaking_note,
              marked_at: r.breaking_marked_at.toISOString(),
              ends_at: r.breaking_ends_at.toISOString(),
            },
      image: imageOf(r),
    };
  }

  /** The union of every report's links in each story, named for the reader. */
  private async entities(
    storyIds: string[],
    locale: string | null,
  ): Promise<Map<string, NewsEntity[]>> {
    const out = new Map<string, NewsEntity[]>();
    if (storyIds.length === 0) return out;
    const { rows } = await this.pool.query<EntityRow>(
      `SELECT DISTINCT ON (m.story_id, e.entity_type, e.entity_id)
              m.story_id, e.entity_type, e.entity_id,
              CASE e.entity_type
                WHEN 'team' THEN t.name
                WHEN 'competition' THEN c.name
                WHEN 'person' THEN COALESCE(p.known_as, p.full_name)
              END AS name,
              CASE WHEN $2::text IS NULL OR e.entity_type = 'fixture' THEN NULL
                   ELSE localised_name(e.entity_type, e.entity_id, $2::text) END AS localised_name
         FROM article m
         JOIN article_entity e ON e.article_id = m.id
         LEFT JOIN team t ON e.entity_type = 'team' AND t.id = e.entity_id
         LEFT JOIN competition c ON e.entity_type = 'competition' AND c.id = e.entity_id
         LEFT JOIN person p ON e.entity_type = 'person' AND p.id = e.entity_id
        WHERE m.story_id = ANY($1::uuid[])
        ORDER BY m.story_id, e.entity_type, e.entity_id`,
      [storyIds, locale],
    );
    // One media query for every linked entity on the page (T-1613, D-284).
    const idsOf = (type: NewsEntity['entity_type']) =>
      rows.filter((r) => r.entity_type === type).map((r) => r.entity_id);
    const index =
      this.media === null
        ? null
        : await this.media.index({
            team: idsOf('team'),
            competition: idsOf('competition'),
            person: idsOf('person'),
          });
    for (const r of rows) {
      const list = out.get(r.story_id) ?? [];
      const media =
        index === null || r.entity_type === 'fixture'
          ? undefined
          : r.entity_type === 'team'
            ? index.crest(r.entity_id)
            : r.entity_type === 'competition'
              ? index.logo(r.entity_id)
              : index.photo(r.entity_id);
      list.push({
        entity_type: r.entity_type,
        entity_id: r.entity_id,
        name: r.name,
        localised_name: r.localised_name,
        ...(media === undefined ? {} : { media }),
      });
      out.set(r.story_id, list);
    }
    return out;
  }
}

/**
 * How far ahead of the database's clock a publisher may date a story and
 * still be listed (T-1391, D-207): clock skew, not a scheduled page.
 */
export const FUTURE_GRACE = '10 minutes';

/** How many rows a section reads for a page of `limit` cards (`Query.fetch`). */
const fetchSize = (limit: number): number => limit * 2 + 10;

/** Whether `a` comes before `b` in the list: newer, or as new with the lower id (the SQL's order). */
/** A row's place in the list: its instant to the microsecond, then its id (T-1816). */
interface Key {
  at_us: string;
  story_id: string;
}

function keyOf(r: CardRow): Key {
  if (r.at_us === undefined) throw new Error('A mixed page reads at_us with every row');
  return { at_us: r.at_us, story_id: r.story_id };
}

/**
 * Whether `a` comes before `b` in the list, as the SQL orders it: newer, or as
 * new with the lower id. `at_us` is fixed-width ISO 8601 in UTC, so it
 * compares as text.
 */
function before(a: Key, b: Key): boolean {
  return a.at_us !== b.at_us ? a.at_us > b.at_us : a.story_id < b.story_id;
}

/** Rows in the list's order, each story once (a waiting story can also be read below the boundary). */
function inOrder(rows: readonly CardRow[]): CardRow[] {
  const seen = new Set<string>();
  return rows
    .filter((r) => !seen.has(r.story_id) && seen.add(r.story_id))
    .sort((a, b) => (before(keyOf(a), keyOf(b)) ? -1 : before(keyOf(b), keyOf(a)) ? 1 : 0));
}

/**
 * The windows the unfiltered latest section is read through (T-1450),
 * back from `before` or now, the last unbounded. Production gains about forty
 * stories an hour, so the first window almost always fills a page.
 */
export const NEWEST_WINDOWS: readonly (string | null)[] = ['3 hours', '1 day', '7 days', null];

/** The instant a card is ordered by: the article's first publication, else its fetch. */
const FIRST_SEEN = `COALESCE((SELECT min(published_at) FROM article_version WHERE article_id = a.id), a.fetched_at)`;

/** No filter at all: the match page's related news reads every story. */
export const NO_FILTERS: NewsFilters = {
  country: null,
  competition: null,
  team: null,
  language: null,
  type: null,
  player: null,
  from: null,
  to: null,
  time_zone: 'UTC',
};

/**
 * The card every section starts from, with the filters folded into its WHERE
 * and the parameters numbered as they are added. Building the text and the
 * list together is what keeps `$n` and `params[n-1]` the same thing.
 */
class Query {
  readonly params: unknown[] = [];
  windowHours: number | null = null;
  private readonly where: string[] = [];
  /**
   * T-1450: conditions on `s0.id` that every story the section can list
   * meets -- a superset, never a filter of its own (the WHERE above still
   * decides). With any, the card is built only for the stories they pick,
   * not for every story there is.
   */
  private readonly picks: string[] = [];
  private readonly language: string;
  /** The reader's locale as a parameter: which sources' articles they are shown (D-178). */
  private readonly reader: string;

  constructor(
    filters: NewsFilters,
    readonly locale: string | null,
  ) {
    this.reader = this.param(locale);
    this.language = this.param(filters.language);
    const linked = (type: string, id: string): void => {
      const entity = this.param(id);
      this.where.push(`EXISTS (SELECT 1 FROM article m JOIN article_entity e ON e.article_id = m.id
         WHERE m.story_id = s.id AND e.entity_type = '${type}' AND e.entity_id = ${entity}::uuid)`);
      this
        .pick(`s0.id IN (SELECT m.story_id FROM article m JOIN article_entity e ON e.article_id = m.id
         WHERE e.entity_type = '${type}' AND e.entity_id = ${entity}::uuid)`);
    };
    if (filters.team !== null) linked('team', filters.team);
    if (filters.competition !== null) linked('competition', filters.competition);
    if (filters.type !== null) {
      const type = this.param(filters.type);
      this.where.push(`EXISTS (SELECT 1 FROM story_label fl
         WHERE fl.story_id = s.id AND fl.superseded_at IS NULL AND fl.story_type = ${type}::text)`);
      this.pick(`s0.id IN (SELECT story_id FROM story_label
         WHERE superseded_at IS NULL AND story_type = ${type}::text)`);
    }
    if (filters.player !== null) linked('person', filters.player);
    // T-1003 (D-124): calendar days in the viewer's zone, against the story's
    // first publication -- the same instant the cards are ordered by.
    if (filters.from !== null) {
      const from = `(${this.param(filters.from)}::date)::timestamp AT TIME ZONE ${this.param(filters.time_zone)}::text`;
      this.where.push(`${FIRST_SEEN} >= ${from}`);
      this.publishedSince(from);
    }
    if (filters.to !== null) {
      this.where.push(
        `${FIRST_SEEN} < ((${this.param(filters.to)}::date + 1)::timestamp AT TIME ZONE ${this.param(filters.time_zone)}::text)`,
      );
    }
    if (filters.country !== null) {
      const country = this.param(filters.country);
      this.where.push(`EXISTS (SELECT 1 FROM article m JOIN article_entity e ON e.article_id = m.id
         LEFT JOIN team t ON e.entity_type = 'team' AND t.id = e.entity_id
         LEFT JOIN competition c ON e.entity_type = 'competition' AND c.id = e.entity_id
         WHERE m.story_id = s.id AND (t.country_id = ${country}::uuid OR c.country_id = ${country}::uuid))`);
    }
  }

  /**
   * The LIMIT a section asks for: more than it shows, because `page` then
   * leaves out what is not an article and a report an earlier card already
   * shows (T-1396, D-211). Deciding that on the few rows read, rather than in
   * the card's WHERE over every story, keeps the section's cost where it was.
   */
  fetch(limit: number): string {
    return this.param(fetchSize(limit));
  }

  /** Adds a parameter and returns its placeholder. */
  param(value: unknown): string {
    this.params.push(value);
    return `$${this.params.length}`;
  }

  /** Narrows the stories the card is built for (`picks`); `s0` is the story. */
  pick(condition: string): void {
    this.picks.push(condition);
  }

  /** Whether the filters already narrow the stories (then `latest` needs no window). */
  get narrowed(): boolean {
    return this.picks.length > 0;
  }

  /**
   * Picks the stories a report of which was fetched, or has a version
   * published, at or after `since` (an SQL timestamp). It holds every story
   * whose card is ordered at or after it: a card's instant is its article's
   * first publication, else that article's fetch.
   */
  publishedSince(since: string): void {
    // T-1457: only a report the reader can be shown counts (a card's article is
    // one: `story_shown_article` and the card's join keep to them), so an
    // English reader's window holds English stories, not every story fetched.
    const shown = `JOIN news_source ps ON ps.id = pa.source_id AND ps.dropped_at IS NULL
         AND news_visible_to(ps.same_language_only, ps.language, ${this.reader}::text)`;
    this.pick(`s0.id IN (
      SELECT pa.story_id FROM article pa ${shown} WHERE pa.fetched_at >= ${since}
      UNION
      SELECT pa.story_id FROM article_version pv JOIN article pa ON pa.id = pv.article_id ${shown}
       WHERE pv.published_at >= ${since})`);
  }

  /**
   * `publishedSince` for a section that already picks its stories by what they
   * are linked to (T-2260): the instant is asked of each picked story, not of
   * every report since `since`. A match's two sides have some 1,800 stories
   * and the window tens of thousands of reports, so on production the pick
   * took 15 ms this way and 140 ms the other (57 ms for the two clubs with the
   * most news, 6,000 stories). It leaves the reader's language and dropped
   * sources to the card, so it is a wider superset, never a narrower one.
   * Written as a value compared, not an EXISTS, which the planner turns back
   * into one join over every report.
   */
  reportedSince(since: string): void {
    this.pick(`(SELECT max(GREATEST(pa.fetched_at,
                  (SELECT max(pv.published_at) FROM article_version pv WHERE pv.article_id = pa.id)))
         FROM article pa WHERE pa.story_id = s0.id) >= ${since}`);
  }

  /**
   * Lists only the cards ordered within `window` back from `anchor` (T-1450).
   * Every story left out is ordered before the window starts, so when the
   * window fills a page's rows, those rows are the unbounded read's.
   */
  recent(anchor: string, window: string): void {
    const since = `(${anchor} - ${this.param(window)}::interval)`;
    this.where.push(`${FIRST_SEEN} >= ${since}`);
    this.publishedSince(since);
  }

  storyCard(): string {
    // T-1391 (D-207): a story whose publisher dates it in the future is not
    // listed until that time comes -- a scheduled page ("listen live on the
    // 24th") is not news yet, and dated ahead it would sit on top of every
    // newest-first list. FUTURE_GRACE allows a publisher's clock a little skew.
    const notFuture = [
      `${FIRST_SEEN} <= now() + interval '${FUTURE_GRACE}'`,
      `(v.published_at IS NULL OR v.published_at <= now() + interval '${FUTURE_GRACE}')`,
    ];
    const where = `WHERE ${[...this.where, ...notFuture].join(' AND ')}`;
    // MATERIALIZED, so the planner starts from the picked stories: inlined, it
    // built every card first and applied the pick as a semi-join over them.
    // The shown article is written out, not called (T-2068): the
    // function is never inlined, and one call per story cost a team's news
    // 1.3 s on production.
    const picked =
      this.picks.length === 0
        ? { cte: '', from: 'story s' }
        : {
            cte: `story_pick AS MATERIALIZED (SELECT s0.id FROM story s0 WHERE ${this.picks.join(' AND ')}),`,
            from: 'story_pick sp JOIN story s ON s.id = sp.id',
          };
    return `WITH ${picked.cte} story_card AS (
      SELECT s.id AS story_id, a.id AS article_id, a.url, a.fetched_at,
             src.id AS source_id, src.name AS source_name, src.homepage_url, src.rights,
             src.via_source_id IS NOT NULL AS searched, src.feed_url,
             (SELECT array_agg(ac.category ORDER BY ac.position, ac.category)
                FROM article_category ac WHERE ac.article_id = a.id) AS categories,
             v.headline, v.summary, v.byline, v.language, v.published_at, v.origin, v.review_state,
             ${FIRST_SEEN} AS at,
             (SELECT count(*)::int - 1 FROM article m JOIN news_source ms ON ms.id = m.source_id
               WHERE m.story_id = s.id
                 AND news_visible_to(ms.same_language_only, ms.language, ${this.reader}::text))
               AS other_reports,
             lb.story_type, lb.origin AS type_origin, lb.created_at AS labelled_at,
             br.note AS breaking_note, br.marked_at AS breaking_marked_at,
             br.ends_at AS breaking_ends_at,
             img.file_key AS image_file_key, img.credit AS image_credit,
             img.licence AS image_licence, img.licence_url AS image_licence_url,
             img.width AS image_width, img.height AS image_height
        FROM ${picked.from}
        JOIN article a ON a.id = ${shownArticleSql('s.id', 's.promoted_article_id', `${this.reader}::text`)}
        JOIN news_source src ON src.id = a.source_id AND src.dropped_at IS NULL
        ${shownImageJoin('a')}
        LEFT JOIN story_label lb ON lb.story_id = s.id AND lb.superseded_at IS NULL
        LEFT JOIN LATERAL (SELECT note, marked_at, ends_at FROM story_breaking b
                     WHERE b.story_id = s.id AND b.cleared_at IS NULL AND b.ends_at > now()
                     ORDER BY b.marked_at DESC LIMIT 1) br ON TRUE
        JOIN LATERAL (
          SELECT headline, summary, byline, language, published_at, origin, review_state
            FROM article_version
           WHERE article_id = a.id
             AND (${this.language}::text IS NULL OR language = ${this.language}::text)
           ORDER BY created_at DESC, version_number DESC
           LIMIT 1
        ) v ON TRUE
        ${where}
    )`;
  }
}
