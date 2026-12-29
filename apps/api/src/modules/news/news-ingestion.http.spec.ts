import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type { Transport, TransportResponse } from '@fmip/ingestion';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { NEWS_TRANSPORT } from './internal/news-transport';
import { PostgresNewsStore } from './internal/news-store';
import { PostgresStoryLabelStore } from './internal/story-label-store';
import { NewsClusteringService } from './news-clustering.service';
import { NewsIngestionService } from './news-ingestion.service';
import { NewsModule } from './news.module';
import { StoryTypeAlertsService } from './story-type-alerts.service';

/**
 * The news job against the real schema (T-142, D-061), with every response
 * scripted: what a feed says is the input, what the tables hold is the output.
 *
 * The properties that matter, each its own test: running twice over the same
 * feed writes nothing the second time; a changed headline is a new version and
 * the old one stays; a headline-only source never stores the summary the feed
 * carried; a publisher's robots.txt is obeyed; a feed that answers 404 or with
 * something that is not a feed is a partial run naming the reason, not an
 * error; a dropped source is not read at all. Then where a report belongs:
 * the teams, competition and match a headline names are linked by id, and two
 * publishers' tellings of one event become one story with the earliest as
 * its original, while a different event about the same teams stays its own.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const ENGLAND = '00000000-0000-4000-8000-000000000101';
const PREMIER_LEAGUE = '00000000-0000-4000-8000-000000000201';
const PL_2025 = '00000000-0000-4000-8000-000000000302';
const REGULAR_SEASON = '00000000-0000-4000-8000-000000000401';
/** Two clubs that exist for this run only, and the match between them. */
const HOME = randomUUID();
const AWAY = randomUUID();
const MATCH = randomUUID();
/** Who hid a story here. */
const ADMIN = randomUUID();
const HOME_NAME = `Testville Rovers ${RUN}`;
const AWAY_NAME = `Otherton Athletic ${RUN}`;

/**
 * Each call links its own pages: since T-1396 a page another source already
 * carries is not written again, and every test here reads a feed of its own.
 */
let pages = 0;
const feedXml = (headline: string, summary = 'What the publisher wrote.'): string => {
  pages += 1;
  return `<?xml version="1.0"?>
<rss version="2.0"><channel><title>Scripted</title><language>en</language>
<item><title>${headline}</title><link>https://scripted.test/one-${RUN}-${pages}</link><guid>one-${RUN}</guid>
<pubDate>Sun, 05 Jan 2025 16:28:00 GMT</pubDate><description>${summary}</description></item>
<item><title>Second ${RUN}</title><link>https://scripted.test/two-${RUN}-${pages}</link><guid>two-${RUN}</guid></item>
</channel></rss>`;
};

/** A feed of the given items, each with a headline, a guid and (usually) a time. */
const feedOf = (items: { headline: string; guid: string; pubDate?: string }[]): string =>
  `<?xml version="1.0"?><rss version="2.0"><channel><title>Scripted</title><language>en</language>${items
    .map(
      (i) =>
        `<item><title>${i.headline}</title><link>https://scripted.test/${i.guid}</link><guid>${i.guid}</guid>${
          i.pubDate === undefined ? '' : `<pubDate>${i.pubDate}</pubDate>`
        }</item>`,
    )
    .join('')}</channel></rss>`;

/** A transport that answers from a table of URL -> response, and remembers what was asked. */
class ScriptedTransport implements Transport {
  readonly asked: string[] = [];
  constructor(readonly answers: Map<string, { status: number; body: string }>) {}
  async request(url: string): Promise<TransportResponse> {
    this.asked.push(url);
    const hit = this.answers.get(url) ?? { status: 404, body: 'not here' };
    return { status: hit.status, body: hit.body, receivedAt: new Date().toISOString() };
  }
}

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('news ingestion', () => {
  let pool: Pool;
  let service: NewsIngestionService;
  let transport: ScriptedTransport;
  let app: NestFastifyApplication;
  const sources: string[] = [];

  const source = async (
    rights: 'headline' | 'summary',
    feedUrl: string,
    dropped = false,
  ): Promise<string> => {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO news_source (name, homepage_url, feed_url, kind, rights, language, dropped_at, dropped_reason)
       VALUES ($1, $6, $2, 'rss', $3, 'en', $4, $5) RETURNING id`,
      [
        `Scripted ${rights} ${feedUrl.slice(-6)} ${RUN}`,
        feedUrl,
        rights,
        dropped ? new Date() : null,
        dropped ? 'asked to be dropped' : null,
        // A publisher of its own (T-1396: one site's two feeds carry one report once).
        `https://publisher-${sources.length}-${RUN}.test`,
      ],
    );
    sources.push(rows[0]!.id);
    return rows[0]!.id;
  };

  const versions = (sourceId: string) =>
    pool.query<{
      external_id: string;
      version_number: number;
      headline: string;
      summary: string | null;
    }>(
      `SELECT a.external_id, v.version_number, v.headline, v.summary
         FROM article a JOIN article_version v ON v.article_id = a.id
        WHERE a.source_id = $1
        ORDER BY a.external_id, v.version_number`,
      [sourceId],
    );

  /** A report an item left with words sixteen minutes old and a story with no original. */
  const leftOver = async (
    sourceId: string,
    externalId: string,
    headline: string,
    hoursAgo: number,
  ): Promise<string> => {
    const { rows } = await pool.query<{ id: string }>(
      `WITH s AS (INSERT INTO story DEFAULT VALUES RETURNING id)
       INSERT INTO article (source_id, story_id, external_id, url)
       SELECT $1, s.id, $2, 'https://scripted.test/' || $2 FROM s RETURNING id`,
      [sourceId, externalId],
    );
    await pool.query(
      `INSERT INTO article_version (article_id, language, version_number, headline, published_at, created_at)
       VALUES ($1, 'en', 1, $2, now() - make_interval(hours => $3), now() - interval '16 minutes')`,
      [rows[0]!.id, headline, hoursAgo],
    );
    return rows[0]!.id;
  };

  const fetches = (sourceId: string) =>
    pool.query<{ status: string; items_seen: number; items_written: number; error: string | null }>(
      `SELECT status, items_seen, items_written, error FROM news_fetch WHERE source_id = $1 ORDER BY started_at`,
      [sourceId],
    );

  beforeAll(async () => {
    transport = new ScriptedTransport(new Map());
    const moduleRef = await Test.createTestingModule({ imports: [DatabaseModule, NewsModule] })
      .overrideProvider(NEWS_TRANSPORT)
      .useValue(transport)
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    service = moduleRef.get(NewsIngestionService);
    // Of all the active sources, this run's alone: another spec's may be gone by its turn.
    const store = moduleRef.get(PostgresNewsStore);
    const active = store.activeSources.bind(store);
    store.activeSources = async () => (await active()).filter(({ id }) => sources.includes(id));
    pool = new Pool({ connectionString: DATABASE_URL });
    await pool.query(
      `INSERT INTO team (id, country_id, name, short_name, kind, gender)
       VALUES ($1, $3, $4, 'TVR', 'club', 'men'), ($2, $3, $5, 'OTA', 'club', 'men')`,
      [HOME, AWAY, ENGLAND, HOME_NAME, AWAY_NAME],
    );
    await pool.query(
      `INSERT INTO entity_alias (entity_type, entity_id, alias, kind, source)
       VALUES ('team', $1, $2, 'alias', 'test')`,
      [AWAY, `The Athletic ${RUN}`],
    );
    await pool.query(
      `INSERT INTO fixture (id, season_id, stage_id, round, kickoff_at, status)
       VALUES ($1, $2, $3, 'Matchday 20', '2025-01-05T15:00:00Z', 'finished')`,
      [MATCH, PL_2025, REGULAR_SEASON],
    );
    await pool.query(
      `INSERT INTO fixture_participant (fixture_id, team_id, side)
       VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
      [MATCH, HOME, AWAY],
    );
  });

  afterAll(async () => {
    if (sources.length > 0) {
      await pool.query(`DELETE FROM news_source WHERE id = ANY($1::uuid[])`, [sources]);
    }
    await pool.query(
      `DELETE FROM story WHERE NOT EXISTS (SELECT 1 FROM article a WHERE a.story_id = story.id)`,
    );
    await pool.query(`DELETE FROM user_account WHERE id = $1`, [ADMIN]);
    await pool.query(`DELETE FROM fixture WHERE id = $1`, [MATCH]);
    await pool.query(`DELETE FROM entity_alias WHERE entity_id IN ($1, $2)`, [HOME, AWAY]);
    await pool.query(`DELETE FROM team WHERE id IN ($1, $2)`, [HOME, AWAY]);
    await pool.end();
    await app.close();
  });

  it('writes each item once, and nothing the second time over the same feed', async () => {
    const url = `https://scripted.test/summary-${RUN}.xml`;
    transport.answers.set(url, { status: 200, body: feedXml('Testville win') });
    const id = await source('summary', url);
    const src = (await pool.query(`SELECT * FROM news_source WHERE id = $1`, [id])).rows[0];

    const first = await service.fetchSource(src);
    expect(first).toMatchObject({ itemsSeen: 2, itemsWritten: 2, partial: null });
    const second = await service.fetchSource(src);
    expect(second).toMatchObject({ itemsSeen: 2, itemsWritten: 0, partial: null });

    const { rows } = await versions(id);
    expect(rows).toEqual([
      {
        external_id: `one-${RUN}`,
        version_number: 1,
        headline: 'Testville win',
        summary: 'What the publisher wrote.',
      },
      { external_id: `two-${RUN}`, version_number: 1, headline: `Second ${RUN}`, summary: null },
    ]);
    const runs = (await fetches(id)).rows;
    expect(runs.map((r) => [r.status, r.items_seen, r.items_written])).toEqual([
      ['succeeded', 2, 2],
      ['succeeded', 2, 0],
    ]);
  });

  it('keeps the old words when the feed changes its mind: a new version, not an edit', async () => {
    const url = `https://scripted.test/changing-${RUN}.xml`;
    transport.answers.set(url, { status: 200, body: feedXml('Before') });
    const id = await source('summary', url);
    const src = (await pool.query(`SELECT * FROM news_source WHERE id = $1`, [id])).rows[0];
    await service.fetchSource(src);
    transport.answers.set(url, { status: 200, body: feedXml('After correction') });
    const report = await service.fetchSource(src);
    expect(report.itemsWritten).toBe(1);
    const { rows } = await versions(id);
    expect(
      rows.filter((r) => r.external_id === `one-${RUN}`).map((r) => [r.version_number, r.headline]),
    ).toEqual([
      [1, 'Before'],
      [2, 'After correction'],
    ]);
  });

  it('stores no summary for a source that grants the headline only, before the database has to refuse it', async () => {
    const url = `https://scripted.test/headline-${RUN}.xml`;
    transport.answers.set(url, {
      status: 200,
      body: feedXml('Only this', 'A summary we may not keep'),
    });
    const id = await source('headline', url);
    const src = (await pool.query(`SELECT * FROM news_source WHERE id = $1`, [id])).rows[0];
    const report = await service.fetchSource(src);
    expect(report).toMatchObject({ itemsWritten: 2, partial: null });
    const { rows } = await versions(id);
    expect(rows.every((r) => r.summary === null)).toBe(true);
  });

  it("obeys the publisher's robots.txt, and records why nothing was read", async () => {
    const url = `https://forbidden.test/feed-${RUN}.xml`;
    transport.answers.set('https://forbidden.test/robots.txt', {
      status: 200,
      body: 'User-agent: *\nDisallow: /feed-',
    });
    transport.answers.set(url, { status: 200, body: feedXml('Never read') });
    const id = await source('summary', url);
    const src = (await pool.query(`SELECT * FROM news_source WHERE id = $1`, [id])).rows[0];
    const report = await service.fetchSource(src);
    expect(report.partial).toMatch(/robots\.txt at https:\/\/forbidden\.test disallows/);
    expect(transport.asked).not.toContain(url);
    expect((await versions(id)).rows).toEqual([]);
    expect((await fetches(id)).rows[0]).toMatchObject({ status: 'partial', items_seen: 0 });
  });

  it('records a feed that is missing or not a feed as a partial run naming the reason', async () => {
    const gone = await source('summary', `https://scripted.test/gone-${RUN}.xml`);
    const notFeed = `https://scripted.test/html-${RUN}.xml`;
    transport.answers.set(notFeed, { status: 200, body: '<html><body>Moved</body></html>' });
    const odd = await source('summary', notFeed);
    for (const [id, expected] of [
      [gone, /^http: feed answered 404/],
      [odd, /^malformed: /],
    ] as const) {
      const src = (await pool.query(`SELECT * FROM news_source WHERE id = $1`, [id])).rows[0];
      const report = await service.fetchSource(src);
      expect(report.partial).toMatch(expected);
      expect((await fetches(id)).rows[0]).toMatchObject({ status: 'partial', items_written: 0 });
    }
  });

  it('links the teams, the competition and the match a headline names, by their own names and aliases', async () => {
    const url = `https://scripted.test/linked-${RUN}.xml`;
    transport.answers.set(url, {
      status: 200,
      body: feedOf([
        {
          headline: `${HOME_NAME} hold on against The Athletic ${RUN} in the Premier League`,
          guid: `linked-${RUN}`,
          pubDate: 'Sun, 05 Jan 2025 17:10:00 GMT',
        },
        // Names as parts of other words, and a club too short to link on, link nothing.
        { headline: `Testville Roversville ${RUN} and Roma`, guid: `unlinked-${RUN}` },
      ]),
    });
    const id = await source('summary', url);
    const src = (await pool.query(`SELECT * FROM news_source WHERE id = $1`, [id])).rows[0];
    await service.fetchSource(src);

    const links = await pool.query<{ external_id: string; entity_type: string; entity_id: string }>(
      `SELECT a.external_id, e.entity_type, e.entity_id
         FROM article a JOIN article_entity e ON e.article_id = a.id
        WHERE a.source_id = $1
        ORDER BY e.entity_type, e.entity_id`,
      [id],
    );
    expect(links.rows.map((r) => [r.external_id, r.entity_type, r.entity_id]).sort()).toEqual(
      [
        [`linked-${RUN}`, 'competition', PREMIER_LEAGUE],
        [`linked-${RUN}`, 'fixture', MATCH],
        [`linked-${RUN}`, 'team', HOME],
        [`linked-${RUN}`, 'team', AWAY],
      ].sort(),
    );
    // A story of one report is its own original.
    const story = await pool.query<{ id: string; promoted_article_id: string }>(
      `SELECT a.id, s.promoted_article_id
         FROM article a JOIN story s ON s.id = a.story_id
        WHERE a.source_id = $1 AND a.external_id = $2`,
      [id, `linked-${RUN}`],
    );
    expect(story.rows[0]!.promoted_article_id).toBe(story.rows[0]!.id);
  });

  it("groups two publishers' reports of one event into one story with the earliest as its original, and keeps a different event apart", async () => {
    const first = `https://scripted.test/first-${RUN}.xml`;
    const second = `https://scripted.test/second-${RUN}.xml`;
    transport.answers.set(first, {
      status: 200,
      body: feedOf([
        {
          headline: `${HOME_NAME} 2-1 ${AWAY_NAME}: late winner`,
          guid: `report-a-${RUN}`,
          pubDate: 'Sun, 05 Jan 2025 16:28:00 GMT',
        },
      ]),
    });
    transport.answers.set(second, {
      status: 200,
      body: feedOf([
        {
          headline: `${HOME_NAME} 2-1 ${AWAY_NAME}: a late winner settles it`,
          guid: `report-b-${RUN}`,
          pubDate: 'Sun, 05 Jan 2025 18:00:00 GMT',
        },
        {
          headline: `${AWAY_NAME} sack manager after ${HOME_NAME} defeat`,
          guid: `sacking-${RUN}`,
          pubDate: 'Mon, 06 Jan 2025 09:00:00 GMT',
        },
      ]),
    });
    const a = await source('summary', first);
    const b = await source('headline', second);
    for (const id of [a, b]) {
      const src = (await pool.query(`SELECT * FROM news_source WHERE id = $1`, [id])).rows[0];
      await service.fetchSource(src);
    }

    const placed = await pool.query<{
      external_id: string;
      story_id: string;
      promoted: string;
      members: string;
    }>(
      `SELECT a.external_id, a.story_id, p.external_id AS promoted,
              (SELECT count(*)::text FROM article m WHERE m.story_id = a.story_id) AS members
         FROM article a
         JOIN story s ON s.id = a.story_id
         JOIN article p ON p.id = s.promoted_article_id
        WHERE a.source_id IN ($1, $2)
        ORDER BY a.external_id`,
      [a, b],
    );
    const byId = new Map(placed.rows.map((r) => [r.external_id, r]));
    expect(byId.get(`report-a-${RUN}`)!.story_id).toBe(byId.get(`report-b-${RUN}`)!.story_id);
    expect(byId.get(`report-b-${RUN}`)!.promoted).toBe(`report-a-${RUN}`);
    expect(byId.get(`report-a-${RUN}`)!.members).toBe('2');
    expect(byId.get(`sacking-${RUN}`)!.story_id).not.toBe(byId.get(`report-a-${RUN}`)!.story_id);
    expect(byId.get(`sacking-${RUN}`)!.promoted).toBe(`sacking-${RUN}`);
    // The story the joined report was born with is gone, not left empty. Only
    // this test's stories are counted: a spec running beside it may hold an
    // empty story for a moment while it cleans up (T-1605).
    const empty = await pool.query(
      `SELECT count(*)::int AS n FROM story s
        WHERE s.promoted_article_id IN (SELECT id FROM article WHERE source_id IN ($1, $2))
          AND NOT EXISTS (SELECT 1 FROM article a WHERE a.story_id = s.id)`,
      [a, b],
    );
    expect(empty.rows[0].n).toBe(0);
  });

  it('goes on past an item that fails, and places its story later (T-2396)', async () => {
    const url = `https://scripted.test/faulty-${RUN}.xml`;
    const guids = ['before', 'faulty', 'after'].map((name) => `${name}-${RUN}`);
    transport.answers.set(url, {
      status: 200,
      body: feedOf(guids.map((guid) => ({ headline: `A report of its own, ${guid}`, guid }))),
    });
    const id = await source('summary', url);
    const src = (await pool.query(`SELECT * FROM news_source WHERE id = $1`, [id])).rows[0];
    const clustering = app.get(NewsClusteringService);
    const place = clustering.place.bind(clustering);
    let placing = 0;
    const spy = vi.spyOn(clustering, 'place').mockImplementation(async (article, firstSeen) => {
      placing += 1;
      if (placing === 2) throw new Error('canceling statement due to statement timeout');
      return place(article, firstSeen);
    });
    expect(await service.fetchSource(src)).toMatchObject({
      itemsSeen: 3,
      itemsWritten: 2,
      partial:
        '1 item(s) could not be written; the first: canceling statement due to statement timeout',
    });
    spy.mockRestore();
    expect((await fetches(id)).rows).toMatchObject([
      { status: 'partial', items_seen: 3, items_written: 2 },
    ]);
    expect((await versions(id)).rows).toHaveLength(3);

    const unplaced = async () =>
      (
        await pool.query<{ external_id: string }>(
          `SELECT a.external_id FROM article a JOIN story s ON s.id = a.story_id
            WHERE a.source_id = $1 AND s.promoted_article_id IS NULL`,
          [id],
        )
      ).rows.map((r) => r.external_id);
    // The feed says the same again: nothing new to write, and the story still has no original.
    expect(await service.fetchSource(src)).toMatchObject({ itemsWritten: 0, partial: null });
    expect(await unplaced()).toEqual([guids[1]]);
    // One left so earlier gets its place, after the hour's reading and with no follower told; this
    // one's words are a moment old, and a run may still be at it.
    const older = await leftOver(id, `older-${RUN}`, `An older report of its own, ${RUN}`, 48);
    const hidden = await leftOver(id, `hidden-${RUN}`, `A hidden report, ${RUN}`, 48);
    await pool.query(
      `WITH admin AS (
         INSERT INTO user_account
           (id, username, display_name, email, country_id, preferred_language, timezone,
            accepted_rules_at, email_verified_at)
         VALUES ($2, $3::text, 'News admin', $3 || '@example.test', $4, 'en', 'Europe/London',
                 now(), now()) RETURNING id)
       INSERT INTO story_hidden (story_id, reason, hidden_by)
       SELECT a.story_id, 'spec', admin.id FROM article a, admin WHERE a.id = $1`,
      [hidden, ADMIN, `news_${RUN}`, ENGLAND],
    );
    expect(await unplaced()).toHaveLength(3);
    const told = vi.spyOn(app.get(StoryTypeAlertsService), 'tell');
    // It gains a type, which tells followers of a fresh report and not of a late one.
    const typed = vi
      .spyOn(app.get(PostgresStoryLabelStore), 'refreshPublisher')
      .mockResolvedValue('labelled');
    transport.answers.set(url, { status: 200, body: feedOf([]) });
    await service.fetchAll();
    expect((await unplaced()).sort()).toEqual([guids[1], `hidden-${RUN}`].sort());
    const { rows } = await pool.query<{ story_id: string }>(
      `SELECT story_id FROM article WHERE id = $1`,
      [older],
    );
    expect(typed).toHaveBeenCalledWith(rows[0]!.story_id);
    expect(told).not.toHaveBeenCalledWith(rows[0]!.story_id);
    typed.mockRestore();
    told.mockRestore();
  });

  it('keeps together two left-over reports that repeat each other and a placed one (T-2396)', async () => {
    const headline = `The same words from three publishers ${RUN}`;
    const [a, b, c] = await Promise.all(
      ['a', 'b', 'c'].map((name) =>
        source('summary', `https://scripted.test/same-${name}-${RUN}.xml`),
      ),
    );
    // The first joins the second's story, the older; the second's own oldest twin is the third's.
    const first = await leftOver(a!, `same-a-${RUN}`, headline, 10);
    const second = await leftOver(b!, `same-b-${RUN}`, headline, 30);
    const third = await leftOver(c!, `same-c-${RUN}`, headline, 20);
    await pool.query(
      `UPDATE story SET promoted_article_id = $1 WHERE id = (SELECT story_id FROM article WHERE id = $1)`,
      [third],
    );
    const list = vi
      .spyOn(app.get(PostgresNewsStore), 'leftOver')
      .mockResolvedValue([first, second]);
    expect(await service.placeLeftOver()).toBe(2);
    list.mockRestore();
    const { rows } = await pool.query<{ id: string; story_id: string; original_in: string | null }>(
      `SELECT a.id, a.story_id, p.story_id AS original_in
         FROM article a JOIN story s ON s.id = a.story_id
         LEFT JOIN article p ON p.id = s.promoted_article_id
        WHERE a.id = ANY ($1::uuid[])`,
      [[first, second, third]],
    );
    // Every story's original is a report of that story.
    for (const row of rows) expect(row.original_in).toBe(row.story_id);
    const storyOf = (id: string) => rows.find((r) => r.id === id)!.story_id;
    expect(storyOf(first)).toBe(storyOf(second));
  });

  it('stops at a story left over that cannot be placed, and does not fail the hour (T-2396)', async () => {
    const id = await source('summary', `https://scripted.test/stuck-${RUN}.xml`);
    const stuck = await leftOver(id, `stuck-${RUN}`, `A stuck report, ${RUN}`, 48);
    const list = vi.spyOn(app.get(PostgresNewsStore), 'leftOver');
    const place = vi.spyOn(app.get(NewsClusteringService), 'place');
    list.mockResolvedValueOnce([stuck, stuck]);
    place.mockRejectedValue(new Error('canceling statement due to statement timeout'));
    expect(await service.placeLeftOver()).toBe(0);
    expect(place).toHaveBeenCalledTimes(1);
    list.mockRejectedValueOnce(new Error('connection refused'));
    expect(await service.placeLeftOver()).toBe(0);
    list.mockRestore();
    place.mockRestore();
  });

  it('stops after five failures in a row and keeps what it had written (T-2396)', async () => {
    const url = `https://scripted.test/away-${RUN}.xml`;
    const items = Array.from({ length: 7 }, (_, i) => ({
      headline: `Before the database went, ${i} ${RUN}`,
      guid: `away-${i}-${RUN}`,
    }));
    transport.answers.set(url, { status: 200, body: feedOf(items) });
    const id = await source('summary', url);
    const src = (await pool.query(`SELECT * FROM news_source WHERE id = $1`, [id])).rows[0];
    const clustering = app.get(NewsClusteringService);
    const place = clustering.place.bind(clustering);
    const spy = vi
      .spyOn(clustering, 'place')
      .mockRejectedValue(new Error('connection refused'))
      .mockImplementationOnce(place);
    const report = await service.fetchSource(src);
    expect(spy).toHaveBeenCalledTimes(6);
    spy.mockRestore();
    expect(report).toMatchObject({ itemsSeen: 7, itemsWritten: 1 });
    expect(report.partial).toContain('connection refused');
    expect((await fetches(id)).rows).toMatchObject([
      { status: 'partial', items_seen: 7, items_written: 1 },
    ]);
  });

  it('fails the run when every item fails, as when the database is away (T-2396)', async () => {
    const url = `https://scripted.test/all-faulty-${RUN}.xml`;
    transport.answers.set(url, {
      status: 200,
      body: feedOf([{ headline: `Lost ${RUN}`, guid: `lost-${RUN}` }]),
    });
    const id = await source('summary', url);
    const src = (await pool.query(`SELECT * FROM news_source WHERE id = $1`, [id])).rows[0];
    const spy = vi
      .spyOn(app.get(NewsClusteringService), 'place')
      .mockRejectedValue(new Error('connection refused'));
    expect(await service.fetchSource(src)).toMatchObject({ partial: 'connection refused' });
    spy.mockRestore();
    expect((await fetches(id)).rows).toMatchObject([
      { status: 'failed', error: 'connection refused' },
    ]);
  });

  it('does not read a dropped source at all', async () => {
    const url = `https://scripted.test/dropped-${RUN}.xml`;
    transport.answers.set(url, { status: 200, body: feedXml('Never') });
    await source('summary', url, true);
    const asked = transport.asked.length;
    const reports = await service.fetchAll();
    expect(reports.length).toBeGreaterThan(0);
    expect(transport.asked.slice(asked)).not.toContain(url);
  });
});
