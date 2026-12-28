import type { Logger } from '@nestjs/common';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type { Transport, TransportResponse } from '@fmip/ingestion';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { GNEWS_SOURCE_ID } from './internal/gnews-store';
import { NEWS_TRANSPORT } from './internal/news-transport';
import { type GNewsConfig, GNewsIngestionService } from './gnews-ingestion.service';
import { NewsModule } from './news.module';

/**
 * The GNews job against the real schema (T-1367, D-185), every answer
 * scripted. Each test reads through an aggregator row of its own, so the
 * seeded GNews row and the day's count of another test are never touched.
 *
 * What matters: no key, no request and no row; each article is filed under
 * its original publisher, with title, description and link and nothing else;
 * the second run writes nothing; a page another source carries is not
 * written again; a dropped publisher is not brought back; the daily ceiling
 * is counted from the runs and refuses without asking; a refusal names
 * GNews' words and never the key.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const KEY = `test-key-${RUN}`;
const ON: GNewsConfig = { on: true, apiKey: KEY, dailyBudget: 90, intervalMinutes: 30 };

interface Article {
  title: string;
  description?: string;
  content?: string;
  url: string;
  image?: string;
  publishedAt?: string;
  /** `name` absent is how an article without a nameable publisher arrives. */
  source: { name?: string; url?: string };
}

/** Answers GNews' search with whatever `next` holds; everything else is a 404. */
class ScriptedGNews implements Transport {
  readonly asked: string[] = [];
  next: { status: number; body: unknown } = { status: 200, body: { articles: [] } };
  async request(url: string): Promise<TransportResponse> {
    this.asked.push(url);
    const hit = url.startsWith('https://gnews.io/api/v4/search?')
      ? this.next
      : { status: 404, body: 'not here' };
    return { status: hit.status, body: hit.body, receivedAt: new Date().toISOString() };
  }
  answer(articles: Article[]): void {
    this.next = { status: 200, body: JSON.stringify({ totalArticles: articles.length, articles }) };
  }
}

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('gnews ingestion', () => {
  let pool: Pool;
  let app: NestFastifyApplication;
  let service: GNewsIngestionService;
  let transport: ScriptedGNews;
  const created: string[] = [];

  const aggregator = async (dropped = false): Promise<string> => {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO news_source (name, homepage_url, kind, rights, language, same_language_only,
                                dropped_at, dropped_reason)
       VALUES ($1, 'https://gnews.test', 'aggregator', 'summary', 'en', true, $2, $3) RETURNING id`,
      [`GNews ${created.length} ${RUN}`, dropped ? new Date() : null, dropped ? 'stopped' : null],
    );
    created.push(rows[0]!.id);
    return rows[0]!.id;
  };

  const fetches = (sourceId: string) =>
    pool.query<{ status: string; items_seen: number; items_written: number; error: string | null }>(
      `SELECT status, items_seen, items_written, error FROM news_fetch
        WHERE source_id = $1 ORDER BY started_at`,
      [sourceId],
    );

  const filed = (aggregatorId: string) =>
    pool.query<{
      publisher: string;
      homepage_url: string;
      kind: string;
      rights: string;
      same_language_only: boolean;
      url: string;
      headline: string;
      summary: string | null;
      published_at: Date | null;
      versions: number;
    }>(
      `SELECT s.name AS publisher, s.homepage_url, s.kind, s.rights, s.same_language_only,
              a.url, v.headline, v.summary, v.published_at,
              (SELECT count(*)::int FROM article_version x WHERE x.article_id = a.id) AS versions
         FROM news_source s
         JOIN article a ON a.source_id = s.id
         JOIN article_version v ON v.article_id = a.id
        WHERE s.via_source_id = $1
        ORDER BY a.url`,
      [aggregatorId],
    );

  beforeAll(async () => {
    transport = new ScriptedGNews();
    const moduleRef = await Test.createTestingModule({ imports: [DatabaseModule, NewsModule] })
      .overrideProvider(NEWS_TRANSPORT)
      .useValue(transport)
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    service = moduleRef.get(GNewsIngestionService);
    pool = new Pool({ connectionString: DATABASE_URL });
  });

  afterAll(async () => {
    if (created.length > 0) {
      // Publishers go with their aggregator (ON DELETE CASCADE), articles with them.
      await pool.query(`DELETE FROM news_source WHERE id = ANY($1::uuid[])`, [created]);
    }
    await pool.query(
      `DELETE FROM story WHERE NOT EXISTS (SELECT 1 FROM article a WHERE a.story_id = story.id)`,
    );
    await pool.end();
    await app.close();
  });

  it('asks nothing and writes nothing without a key', async () => {
    const before = (await fetches(GNEWS_SOURCE_ID)).rows.length;
    const asked = transport.asked.length;
    const off = await service.run({ on: false, reason: 'GNEWS_API_KEY is empty' });
    expect(off).toBeNull();
    expect(transport.asked.length).toBe(asked);
    expect((await fetches(GNEWS_SOURCE_ID)).rows.length).toBe(before);
  });

  it('the seeded GNews row is an aggregator (D-346), summary, English, for English readers, with no photo right', async () => {
    const { rows } = await pool.query(
      `SELECT name, kind, rights, language, same_language_only, feed_url, image_licence, via_source_id
         FROM news_source WHERE id = $1`,
      [GNEWS_SOURCE_ID],
    );
    expect(rows[0]).toEqual({
      name: 'GNews',
      kind: 'aggregator',
      rights: 'summary',
      language: 'en',
      same_language_only: true,
      feed_url: null,
      image_licence: null,
      via_source_id: null,
    });
  });

  it('files each article under its original publisher, once, with no content and no photo', async () => {
    const id = await aggregator();
    transport.answer([
      {
        title: `Testville win the derby ${RUN}`,
        description: 'A late goal settled it.',
        content: `The truncated body ${RUN} ... [2000 chars]`,
        url: `https://www.post-${RUN}.example/football/derby`,
        image: `https://cdn.post-${RUN}.example/derby.jpg`,
        publishedAt: '2026-10-04T09:30:00Z',
        source: { name: `The Example Post ${RUN}`, url: `https://www.post-${RUN}.example` },
      },
      {
        title: `Otherton sack their manager ${RUN}`,
        url: `https://times-${RUN}.example/sport/sacking`,
        source: { name: `Example Times ${RUN}` },
      },
      { title: 'Nobody wrote this', url: `https://anon-${RUN}.example/x`, source: {} },
    ]);

    const first = await service.run(ON, id);
    expect(first).toMatchObject({ itemsSeen: 2, itemsWritten: 2 });
    expect(first!.partial).toContain('1 article(s)');
    const asked = new URL(transport.asked.at(-1)!);
    expect(asked.searchParams.get('lang')).toBe('en');

    const { rows } = await filed(id);
    expect(rows).toEqual([
      {
        publisher: `Example Times ${RUN}`,
        homepage_url: `https://times-${RUN}.example`,
        kind: 'aggregated',
        rights: 'summary',
        same_language_only: true,
        url: `https://times-${RUN}.example/sport/sacking`,
        headline: `Otherton sack their manager ${RUN}`,
        summary: null,
        published_at: null,
        versions: 1,
      },
      {
        publisher: `The Example Post ${RUN}`,
        homepage_url: `https://www.post-${RUN}.example`,
        kind: 'aggregated',
        rights: 'summary',
        same_language_only: true,
        url: `https://www.post-${RUN}.example/football/derby`,
        headline: `Testville win the derby ${RUN}`,
        summary: 'A late goal settled it.',
        published_at: new Date('2026-10-04T09:30:00Z'),
        versions: 1,
      },
    ]);
    const content = await pool.query(
      `SELECT count(*)::int AS n FROM article_version WHERE body LIKE $1 OR summary LIKE $1`,
      [`%truncated body ${RUN}%`],
    );
    expect(content.rows[0].n).toBe(0);
    const images = await pool.query(
      `SELECT count(*)::int AS n FROM article_image i JOIN article a ON a.id = i.article_id
         JOIN news_source s ON s.id = a.source_id WHERE s.via_source_id = $1`,
      [id],
    );
    expect(images.rows[0].n).toBe(0);
    expect(transport.asked.some((u) => u.includes(`cdn.post-${RUN}`))).toBe(false);

    // The same answer again: nothing new, no second publisher row.
    const second = await service.run(ON, id);
    expect(second).toMatchObject({ itemsSeen: 2, itemsWritten: 0 });
    const publishers = await pool.query(
      `SELECT count(*)::int AS n FROM news_source WHERE via_source_id = $1`,
      [id],
    );
    expect(publishers.rows[0].n).toBe(2);
    // Every run is a news_fetch row of the aggregator.
    expect((await fetches(id)).rows.map((r) => r.status)).toEqual(['partial', 'partial']);
  });

  it('goes on past an article that fails, and keeps the key out of the reason (T-2396)', async () => {
    const id = await aggregator();
    const article = (n: number): Article => ({
      title: `Guarded ${n} ${RUN}`,
      url: `https://guarded-${RUN}.example/a/${n}`,
      source: { name: `Guarded ${RUN}`, url: `https://guarded-${RUN}.example` },
    });
    transport.answer([article(1), article(2)]);
    const spy = vi
      .spyOn(service['gnews'], 'publisher')
      .mockRejectedValueOnce(new Error(`refused with ${KEY}`));
    expect(await service.run(ON, id)).toMatchObject({
      itemsSeen: 2,
      itemsWritten: 1,
      partial: '1 item(s) could not be written; the first: refused with [key]',
    });
    spy.mockRestore();
    expect((await filed(id)).rows.map((r) => r.headline)).toEqual([`Guarded 2 ${RUN}`]);
  });

  it('stops after five failures in a row and keeps what it had written (T-2396)', async () => {
    const id = await aggregator();
    transport.answer(
      Array.from({ length: 7 }, (_, n) => ({
        title: `Away ${n} ${RUN}`,
        url: `https://away-${RUN}.example/a/${n}`,
        source: { name: `Away ${RUN}`, url: `https://away-${RUN}.example` },
      })),
    );
    const gnews = service['gnews'];
    const publisher = gnews.publisher.bind(gnews);
    const spy = vi
      .spyOn(gnews, 'publisher')
      .mockRejectedValue(new Error('connection refused'))
      .mockImplementationOnce(publisher);
    const report = await service.run(ON, id);
    expect(spy).toHaveBeenCalledTimes(6);
    spy.mockRestore();
    expect(report).toMatchObject({ itemsSeen: 7, itemsWritten: 1 });
  });

  it('does not write a page another source already carries', async () => {
    const id = await aggregator();
    const feed = await pool.query<{ id: string }>(
      `INSERT INTO news_source (name, homepage_url, feed_url, kind, rights, language)
       VALUES ($1, $2, $3, 'rss', 'summary', 'en') RETURNING id`,
      [`Feed ${RUN}`, `https://www.dup-${RUN}.example`, `https://dup-${RUN}.example/rss`],
    );
    created.push(feed.rows[0]!.id);
    const story = await pool.query<{ id: string }>(`INSERT INTO story DEFAULT VALUES RETURNING id`);
    await pool.query(
      `INSERT INTO article (source_id, story_id, external_id, url) VALUES ($1, $2, 'one', $3)`,
      [
        feed.rows[0]!.id,
        story.rows[0]!.id,
        `https://www.dup-${RUN}.example/story/1/?at_medium=RSS&at_campaign=rss`,
      ],
    );
    transport.answer([
      {
        title: `Already carried ${RUN}`,
        url: `https://dup-${RUN}.example/story/1`,
        source: { name: `Dup ${RUN}`, url: `https://dup-${RUN}.example` },
      },
      {
        title: `Not carried ${RUN}`,
        url: `https://dup-${RUN}.example/story/2`,
        source: { name: `Dup ${RUN}`, url: `https://dup-${RUN}.example` },
      },
    ]);
    const report = await service.run(ON, id);
    expect(report).toMatchObject({ itemsSeen: 2, itemsWritten: 1, partial: null });
    expect((await filed(id)).rows.map((r) => r.headline)).toEqual([`Not carried ${RUN}`]);
  });

  it('does not bring back a dropped publisher, read directly or through GNews', async () => {
    const id = await aggregator();
    const direct = await pool.query<{ id: string }>(
      `INSERT INTO news_source (name, homepage_url, feed_url, kind, rights, language,
                                dropped_at, dropped_reason)
       VALUES ($1, $2, $3, 'rss', 'summary', 'en', now(), 'asked to be dropped') RETURNING id`,
      [`Gone ${RUN}`, `https://gone-${RUN}.example`, `https://feeds.other-${RUN}.example/gone`],
    );
    created.push(direct.rows[0]!.id);
    const article = (host: string, n: number): Article => ({
      title: `${host} ${n} ${RUN}`,
      url: `https://${host}-${RUN}.example/a/${n}`,
      source: { name: `${host} ${RUN}`, url: `https://www.${host}-${RUN}.example` },
    });
    transport.answer([article('gone', 1), article('kept', 1)]);
    expect(await service.run(ON, id)).toMatchObject({ itemsSeen: 2, itemsWritten: 1 });

    expect((await filed(id)).rows.map((r) => r.headline)).toEqual([`kept 1 ${RUN}`]);

    // The console drops the GNews publisher (its items go with it, as any
    // dropped source's do): its next article is not written.
    await pool.query(
      `UPDATE news_source SET dropped_at = now(), dropped_reason = 'asked'
        WHERE via_source_id = $1 AND homepage_url = $2`,
      [id, `https://www.kept-${RUN}.example`],
    );
    transport.answer([article('kept', 2)]);
    expect(await service.run(ON, id)).toMatchObject({ itemsSeen: 1, itemsWritten: 0 });
    expect((await filed(id)).rows).toEqual([]);
  });

  it('holds the daily ceiling from the stored runs, asking nothing once it is spent', async () => {
    const id = await aggregator();
    transport.answer([]);
    const one = { ...ON, dailyBudget: 1 };
    expect(await service.run(one, id)).toMatchObject({ partial: null });
    const asked = transport.asked.length;
    const refused = await service.run(one, id);
    expect(refused!.partial).toBe('daily request budget of 1 spent');
    expect(transport.asked.length).toBe(asked);
    // A refused run sent nothing, so it does not count: a ceiling of 2 allows one more.
    expect(await service.run({ ...ON, dailyBudget: 2 }, id)).toMatchObject({ partial: null });
    expect(transport.asked.length).toBe(asked + 1);
    expect((await service.run({ ...ON, dailyBudget: 2 }, id))!.partial).toBe(
      'daily request budget of 2 spent',
    );
  });

  it("records GNews' refusal in its words, never the key", async () => {
    const id = await aggregator();
    transport.next = { status: 401, body: { errors: ['You did not provide a valid API key.'] } };
    const report = await service.run(ON, id);
    expect(report!.partial).toBe('http: GNews answered 401: You did not provide a valid API key.');
    const { rows } = await fetches(id);
    expect(rows).toEqual([expect.objectContaining({ status: 'partial', error: report!.partial })]);
    expect(JSON.stringify(rows)).not.toContain(KEY);
  });

  it('takes the two searches in turn and leaves out another code of football (T-1400, D-215)', async () => {
    const id = await aggregator();
    transport.answer([]);
    await service.run(ON, id);
    const first = new URL(transport.asked.at(-1)!);
    expect(first.searchParams.get('q')).toContain('soccer');
    expect(first.searchParams.has('country')).toBe(false);

    // The day's second request: "football" from UK publishers. Its answer
    // carries one NFL item and one association football item (titles and
    // descriptions as GNews brought them to production).
    transport.answer([
      {
        title: `Bills rule out Ed Oliver, Joshua Palmer, wait on WR DJ Moore ${RUN}`,
        description:
          'Bills wide receiver DJ Moore returned to practice in a noncontact jersey and will be designated as questionable for "Monday Night Football" against the Rams.',
        url: `https://bills-${RUN}.example/injuries`,
        source: { name: `Bills Desk ${RUN}` },
      },
      {
        title: `Jamie Carragher fumes Man City 'kidding' football ${RUN}`,
        description: 'ERLING HAALAND sent the Manchester City fans bananas.',
        url: `https://sun-${RUN}.example/carragher`,
        source: { name: `Sun Desk ${RUN}` },
      },
    ]);
    const second = await service.run(ON, id);
    const asked = new URL(transport.asked.at(-1)!);
    expect(asked.searchParams.get('q')).toBe('football');
    expect(asked.searchParams.get('country')).toBe('gb');
    expect(second).toMatchObject({ itemsSeen: 2, itemsWritten: 1 });
    expect((await filed(id)).rows.map((r) => r.headline)).toEqual([
      `Jamie Carragher fumes Man City 'kidding' football ${RUN}`,
    ]);
  });

  it('leaves out a TV, showbiz or school sport page and counts it (T-1874, D-449)', async () => {
    const id = await aggregator();
    // Addresses and headlines as GNews brought them to production, with the
    // run's mark; the last is a football report in a football section.
    transport.answer([
      {
        title: `Coleen Rooney's special message to Wayne ahead of I'm A Celebrity ${RUN}`,
        url: `https://echo-${RUN}.example/news/showbiz-news/coleen-rooneys-special-message-wayne-34920933`,
        source: { name: `Echo Desk ${RUN}` },
      },
      {
        title: `Vote for the Hometeam Playoff Performer of the Week ${RUN}`,
        description: 'Field hockey and soccer standouts from Central Massachusetts.',
        url: `https://telegram-${RUN}.example/story/sports/high-school/athlete-of-the-week/2026/11/16/vote/92809653007/`,
        source: { name: `Telegram Desk ${RUN}` },
      },
      {
        title: `Man United icon Wayne Rooney makes I'm A Celebrity 2026 decision ${RUN}`,
        url: `https://men-${RUN}.example/sport/football/football-news/wayne-rooney-im-a-celeb-34850918`,
        source: { name: `MEN Desk ${RUN}` },
      },
      {
        title: `Unai Emery calls for major change in football ${RUN}`,
        url: `https://men-${RUN}.example/sport/football/football-news/unai-emery-34810001`,
        source: { name: `MEN Desk ${RUN}` },
      },
    ]);
    const log = vi.spyOn((service as unknown as { log: Logger }).log, 'log');
    try {
      expect(await service.run(ON, id)).toMatchObject({ itemsSeen: 4, itemsWritten: 1 });
      expect(log).toHaveBeenCalledWith(
        'gnews items left out',
        expect.objectContaining({
          event: 'news.gnews_left_out',
          // The Hometeam vote is school sport by its words first (otherCodeOf).
          other_code: 1,
          not_football_page: 2,
        }),
      );
    } finally {
      log.mockRestore();
    }
    expect((await filed(id)).rows.map((r) => r.headline)).toEqual([
      `Unai Emery calls for major change in football ${RUN}`,
    ]);
  });

  it('closes a run a stopped process left open, instead of refusing every later run', async () => {
    const id = await aggregator();
    // Production's GNews row from 2026-10-11 20:05 UTC: opened, never closed.
    await pool.query(
      `INSERT INTO news_fetch (source_id, started_at) VALUES ($1, now() - interval '20 hours')`,
      [id],
    );
    transport.answer([]);
    expect(await service.run(ON, id)).toMatchObject({ partial: null });
    const { rows } = await fetches(id);
    expect(rows).toEqual([
      expect.objectContaining({ status: 'failed', error: expect.stringContaining('abandoned') }),
      expect.objectContaining({ status: 'succeeded' }),
    ]);
    // A run opened a moment ago is another process's, and still refuses.
    await pool.query(`INSERT INTO news_fetch (source_id) VALUES ($1)`, [id]);
    expect((await service.run(ON, id))!.partial).toBe('a fetch of this source was already open');
  });

  it('asks nothing when its row is dropped', async () => {
    const id = await aggregator(true);
    const asked = transport.asked.length;
    expect(await service.run(ON, id)).toBeNull();
    expect(transport.asked.length).toBe(asked);
    expect((await fetches(id)).rows).toEqual([]);
  });
});
