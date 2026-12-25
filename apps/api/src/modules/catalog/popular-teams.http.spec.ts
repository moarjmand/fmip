import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { POPULAR_TEAMS, POPULAR_TEAMS_DAYS, type PopularTeamsResponse } from '@fmip/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { CatalogModule } from './catalog.module';

// `GET /teams/popular` (T-2271, D-564) against the real schema. The stories
// are in `qaa`, a language tag reserved for private use, so no other suite's
// stories can come before these clubs.
const DATABASE_URL = process.env.DATABASE_URL;
const ENGLAND = '00000000-0000-4000-8000-000000000101';
const RUN = randomUUID().slice(0, 8);
const LANGUAGE = 'qaa';
const TEAMS = { most: randomUUID(), some: randomUUID(), old: randomUUID(), nation: randomUUID() };

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('popular teams', () => {
  let app: NestFastifyApplication;
  let pool: Pool;
  let source: string;
  const stories: string[] = [];
  const articles: string[] = [];

  /** One article about `team`, in `language`, in a story of its own unless given one. */
  async function article(
    team: string,
    {
      language = LANGUAGE,
      daysAgo = 1,
      story,
    }: { language?: string; daysAgo?: number; story?: string } = {},
  ): Promise<string> {
    let storyId = story;
    if (storyId === undefined) {
      storyId = randomUUID();
      stories.push(storyId);
      await pool.query(`INSERT INTO story (id) VALUES ($1)`, [storyId]);
    }
    const id = randomUUID();
    articles.push(id);
    await pool.query(
      `INSERT INTO article (id, source_id, story_id, external_id, url, fetched_at)
       VALUES ($1::uuid, $2, $3, $1::uuid::text, 'https://example.test/' || $1::uuid::text, now() - make_interval(days => $4))`,
      [id, source, storyId, daysAgo],
    );
    await pool.query(
      `INSERT INTO article_version (article_id, language, version_number, headline, published_at)
       VALUES ($1, $2, 1, 'A headline', now())`,
      [id, language],
    );
    await pool.query(
      `INSERT INTO article_entity (article_id, entity_type, entity_id) VALUES ($1, 'team', $2)`,
      [id, team],
    );
    return storyId;
  }

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [DatabaseModule, CatalogModule],
    }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    pool = new Pool({ connectionString: DATABASE_URL });
    const src = await pool.query<{ id: string }>(
      `INSERT INTO news_source (name, homepage_url, feed_url, kind, rights, language)
       VALUES ($1, 'https://scripted.test', $2, 'rss', 'summary', 'en') RETURNING id`,
      [`Popular Source ${RUN}`, `https://scripted.test/popular-${RUN}.xml`],
    );
    source = src.rows[0]!.id;
    for (const [key, id] of Object.entries(TEAMS)) {
      await pool.query(
        `INSERT INTO team (id, name, kind, gender, country_id) VALUES ($1, $2, $3, 'men', $4)`,
        [id, `Popular ${key} ${RUN}`, key === 'nation' ? 'national' : 'club', ENGLAND],
      );
    }
    // Two stories about one club; three reports of one story about the other.
    await article(TEAMS.most, { language: `${LANGUAGE}-IR` });
    await article(TEAMS.most);
    const shared = await article(TEAMS.some);
    await article(TEAMS.some, { story: shared });
    await article(TEAMS.some, { story: shared });
    for (let i = 0; i < 3; i += 1) {
      await article(TEAMS.old, { daysAgo: POPULAR_TEAMS_DAYS + 5 });
      await article(TEAMS.nation);
    }
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM article WHERE id = ANY($1::uuid[])`, [articles]);
    await pool.query(`DELETE FROM news_source WHERE id = $1`, [source]);
    await pool.query(`DELETE FROM story WHERE id = ANY($1::uuid[])`, [stories]);
    await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [Object.values(TEAMS)]);
    await pool.end();
    await app.close();
  });

  const popular = async (locale: string): Promise<PopularTeamsResponse> => {
    const response = await app.inject({ method: 'GET', url: `/teams/popular?locale=${locale}` });
    expect(response.statusCode).toBe(200);
    return response.json();
  };

  it('ranks clubs by the stories of the reader’s language, a story once', async () => {
    const answer = await popular(`${LANGUAGE}-IR`);
    expect(answer.ranked_by).toBe('news');
    expect(answer.teams.length).toBeLessThanOrEqual(POPULAR_TEAMS);
    expect(answer.teams.slice(0, 2).map((team) => team.id)).toEqual([TEAMS.most, TEAMS.some]);
    // No image stored for them: said, never drawn as if there were one (rule 3).
    expect(answer.teams[0]?.crest.coverage).toBe('not_supplied');
  });

  it('leaves out a national side, and a club only old news is about', async () => {
    const ids = (await popular(LANGUAGE)).teams.map((team) => team.id);
    expect(ids).not.toContain(TEAMS.nation);
    expect(ids).not.toContain(TEAMS.old);
  });

  it('puts a crest on every team of the whole list only when asked', async () => {
    const plain = (await app.inject({ method: 'GET', url: '/teams' })).json() as {
      teams: object[];
    };
    expect(plain.teams.some((team) => 'crest' in team)).toBe(false);
    const drawn = (await app.inject({ method: 'GET', url: '/teams?crests=1' })).json() as {
      teams: object[];
    };
    expect(drawn.teams.length).toBeGreaterThan(0);
    expect(drawn.teams.every((team) => 'crest' in team)).toBe(true);
  });
});
