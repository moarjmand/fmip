import type { ScoreCard } from '@fmip/contracts';
import { randomUUID } from 'node:crypto';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { Pool, type PoolClient } from 'pg';
import { AppModule } from '../app.module';
import { PG_JOBS_POOL, PG_POOL, PG_REQUEST_POOL } from '../database/database.module';
import { HTTP_APP_OPTIONS } from '../http-options';
import { CrewService } from '../modules/crew/crew.service';
import { CrewJournalStore } from '../modules/crew/internal/journal-store';
import { CrewWriter } from '../modules/crew/internal/writer';
import { FixturesService } from '../modules/fixtures/fixtures.service';
import { IdentityService } from '../modules/identity/identity.service';
import { PostgresNewsReadStore } from '../modules/news/internal/news-read-store';
import { onePool } from './one-pool';
import { insertCrew } from './robot';

/**
 * The whole site for the crew's acts (T-2457, D-658): a league with a table,
 * a match tomorrow, one being played, a story, some people, and two of the
 * crew. Each act runs as it will on the server, through the routes. One
 * connection, one transaction, never committed; `site.close()` at the end.
 */
const PREMIER_LEAGUE = '00000000-0000-4000-8000-000000000201';
const ENGLAND = '00000000-0000-4000-8000-000000000101';
const [UNITED, LIVERPOOL, MADRID] = [601, 602, 603].map(
  (id) => `00000000-0000-4000-8000-000000000${String(id)}`,
) as [string, string, string];

export interface JournalRow {
  status: string;
  reason: string | null;
  target: Record<string, string>;
  route: string | null;
  http_status: number | null;
  refusal: string | null;
  expected: boolean | null;
  made: Record<string, string> | null;
  seen: boolean | null;
  said: string | null;
}

export interface CrewMemberOfSpec {
  name: string;
  id: string;
  username: string;
}

export interface CrewSite {
  client: PoolClient;
  app: NestFastifyApplication;
  journal: CrewJournalStore;
  /** What the model answers next, in turn, and how often it was asked. */
  model: { answers: string[]; prompts: string[] };
  match: { tomorrow: string; live: string };
  story: string;
  people: Record<'ada' | 'bo' | 'cyd' | 'dan' | 'eve' | 'fay', { id: string; username: string }>;
  crew: [CrewMemberOfSpec, CrewMemberOfSpec];
  /** Has one of the crew do an act now, with its own dice, and reads what the journal says. */
  act: (
    member: CrewMemberOfSpec,
    act: string,
    seed?: string,
    persona?: number,
  ) => Promise<JournalRow>;
  /** Tries seeds until the act ends so; for an act that may open one of several routes. */
  acts: (member: CrewMemberOfSpec, act: string, seeds: number) => Promise<JournalRow[]>;
  ids: (sql: string, values?: unknown[]) => Promise<string[]>;
  /** Asks the site as one of the people, signed in. */
  as: (
    person: { id: string },
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    url: string,
    body?: object,
  ) => Promise<{ statusCode: number; json: <T>() => T }>;
  close: () => Promise<void>;
}

/** The one connection, where a write that the database refuses undoes itself, as it does on a server. */
function forgiving(client: PoolClient): Pool {
  const pool = onePool(client);
  const query = async (text: unknown, ...rest: unknown[]): Promise<unknown> => {
    const run = pool.query.bind(pool) as unknown as (...args: unknown[]) => Promise<unknown>;
    const sql = typeof text === 'string' ? text : ((text as { text?: string }).text ?? '');
    if (!/^\s*(INSERT|UPDATE|DELETE)\b/i.test(sql)) return run(text, ...rest);
    const [, answer] = await Promise.allSettled([run('SAVEPOINT single'), run(text, ...rest)]);
    await run(
      answer.status === 'fulfilled' ? 'RELEASE SAVEPOINT single' : 'ROLLBACK TO SAVEPOINT single',
    );
    if (answer.status === 'rejected') throw answer.reason;
    return answer.value;
  };
  return { ...pool, query } as unknown as Pool;
}

const NAMES = ['ada', 'bo', 'cyd', 'dan', 'eve', 'fay'] as const;

/**
 * `removals`: this file starts removals of the crew. One runs at a time on a
 * database, so files that do so take turns, this one to the end of its transaction.
 */
export async function crewSite(
  databaseUrl: string,
  { removals = false }: { removals?: boolean } = {},
): Promise<CrewSite> {
  const run = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-7);
  const real = new Pool({ connectionString: databaseUrl, max: 1 });
  const client = await real.connect();
  await client.query('BEGIN');
  if (removals)
    await client.query("SELECT pg_advisory_xact_lock(hashtext('specs that remove the crew'))");
  const ids = async (sql: string, values: unknown[] = []): Promise<string[]> =>
    (await client.query<{ id: string }>(sql, values)).rows.map((row) => row.id);

  const usernames = NAMES.map((name) => `ca_${run}_${name}`);
  const people = await ids(
    `INSERT INTO user_account
       (username, display_name, email, country_id, preferred_language, timezone,
        accepted_rules_at, email_verified_at, created_at)
     SELECT name, 'Person ' || n, name || '@example.test', $2, 'en', 'UTC', now(), now(),
            now() - interval '20 days'
       FROM unnest($1::text[]) WITH ORDINALITY AS u (name, n) ORDER BY n RETURNING id`,
    [usernames, ENGLAND],
  );

  const [season] = await ids(
    `INSERT INTO season (competition_id, label, start_date, end_date)
     VALUES ($1, $2, current_date - 200, current_date + 100) RETURNING id`,
    [PREMIER_LEAGUE, `crew acts ${run}`],
  );
  const fixture = async (
    home: string,
    away: string,
    at: string,
    status: string,
    score: [number, number] | null,
  ): Promise<string> => {
    const id = randomUUID();
    await client.query(
      `INSERT INTO fixture (id, season_id, kickoff_at, status, minute)
       VALUES ($1, $2, now() + $3::interval, $4, $5)`,
      [id, season, at, status, status === 'live' ? 60 : null],
    );
    await client.query(
      `INSERT INTO fixture_participant (fixture_id, team_id, side)
       VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
      [id, home, away],
    );
    if (score !== null)
      await client.query(
        `INSERT INTO fixture_score (fixture_id, kind, home, away)
         SELECT $1, kind, $3, $4 FROM unnest($2::text[]) AS kind`,
        [id, status === 'live' ? ['current'] : ['current', 'full_time'], ...score],
      );
    return id;
  };
  // Four rounds, so that the table has something to say.
  for (const days of [28, 21, 14, 7]) {
    await fixture(UNITED, LIVERPOOL, `-${String(days)} days`, 'finished', [2, 0]);
    await fixture(LIVERPOOL, MADRID, `-${String(days + 1)} days`, 'finished', [1, 1]);
  }
  const match = {
    tomorrow: await fixture(UNITED, LIVERPOOL, '26 hours', 'scheduled', null),
    live: await fixture(MADRID, UNITED, '-1 hour', 'live', [0, 1]),
  };

  const [source] = await ids(
    `INSERT INTO news_source (name, homepage_url, feed_url, kind, rights, language)
     VALUES ($1, 'https://crew.test', $1, 'rss', 'headline', 'en') RETURNING id`,
    [`https://crew.test/${run}.xml`],
  );
  const [story] = await ids('INSERT INTO story DEFAULT VALUES RETURNING id');
  const [article] = await ids(
    `INSERT INTO article (source_id, story_id, external_id, url)
     VALUES ($1, $2, $3, 'https://crew.test/a') RETURNING id`,
    [source, story, run],
  );
  await client.query(
    `INSERT INTO article_version (article_id, language, version_number, headline, published_at)
     VALUES ($1, 'en', 1, 'A story for the crew', now() - interval '1 hour')`,
    [article],
  );
  await client.query(
    `INSERT INTO article_entity (article_id, entity_type, entity_id) VALUES ($1, 'team', $2)`,
    [article, UNITED],
  );
  await client.query('UPDATE story SET promoted_article_id = $2 WHERE id = $1', [story, article]);

  const crew: CrewMemberOfSpec[] = [];
  for (const [n, of] of [
    { language: 'en', lean: 'form', mission: 'match_talk', teams: [UNITED, LIVERPOOL] },
    { language: 'fa', lean: 'table', mission: 'groups', teams: [MADRID] },
  ].entries()) {
    const name = `s${run}${String(n)}`;
    const id = await insertCrew(client, name);
    await client.query('INSERT INTO crew_member (name, user_id, acting) VALUES ($1, $2, true)', [
      name,
      id,
    ]);
    await client.query('INSERT INTO crew_persona (name, version, persona) VALUES ($1, 1, $2)', [
      name,
      JSON.stringify({
        display_name: 'Agent Spec',
        display_name_fa: 'ربات آزمون',
        voice: 'Dry.',
        habits: { read: 3, predict: 3, talk: 3, social: 3, groups: 3 },
        competitions: [{ id: PREMIER_LEAGUE, name: 'Premier League' }],
        ...of,
        teams: of.teams.map((team) => ({
          id: team,
          name: { [UNITED]: 'Manchester United', [LIVERPOOL]: 'Liverpool' }[team] ?? 'Real Madrid',
        })),
      }),
    ]);
    crew.push({ name, id, username: `agent-crew-${name}` });
  }

  const pool = forgiving(client);
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(PG_POOL)
    .useValue(pool)
    .overrideProvider(PG_REQUEST_POOL)
    .useValue(pool)
    .overrideProvider(PG_JOBS_POOL)
    .useValue(pool)
    .compile();
  const app = moduleRef.createNestApplication<NestFastifyApplication>(
    new FastifyAdapter(),
    HTTP_APP_OPTIONS,
  );
  await app.init();
  await app.getHttpAdapter().getInstance().ready();

  // Other files' matches and stories come and go beside this one's, and one of them may be
  // gone between the list and the act: the crew meets those of its own site alone.
  const own = new Set(await ids('SELECT id FROM fixture WHERE season_id = $1', [season]));
  const fixtures = app.get(FixturesService);
  const scores = fixtures.scores.bind(fixtures);
  fixtures.scores = async (...asked) => {
    const answer = await scores(...asked);
    if (answer.kind !== 'ok') return answer;
    const mine = (cards: ScoreCard[]) => cards.filter((card) => own.has(card.id));
    const pinned = mine(answer.response.pinned);
    const groups = answer.response.groups
      .map((group) => ({ ...group, fixtures: mine(group.fixtures) }))
      .filter((group) => group.fixtures.length > 0);
    const total = groups.reduce((sum, group) => sum + group.fixtures.length, pinned.length);
    return { kind: 'ok', response: { ...answer.response, total, pinned, groups } };
  };
  const news = app.get(PostgresNewsReadStore);
  const latest = news.latest.bind(news);
  news.latest = async (filters, locale, before) => {
    // Of many: theirs may be newer than ours, and fill a page.
    const { cards } = await latest(filters, locale, before, 500);
    return { cards: cards.filter((card) => card.story_id === story), nextBefore: null };
  };

  // The gate and the ceilings are tried in `writer.spec.ts`; here a text is a text.
  const model: CrewSite['model'] = { answers: [], prompts: [] };
  app.get(CrewWriter).write = (what) => {
    model.prompts.push([...what.facts, ...(what.talk ?? []).map((line) => line.text)].join('\n'));
    const said = model.answers.shift();
    return Promise.resolve(
      said === undefined
        ? { ok: false, reason: 'no_model' }
        : {
            ok: true,
            words: { said, model: 'spec', prompt_version: 'crew@2', tokens_in: 1, tokens_out: 1 },
          },
    );
  };

  const journal = app.get(CrewJournalStore);
  const service = app.get(CrewService);
  let number = 0;
  const act: CrewSite['act'] = async (member, name, seed = 'spec', persona = 1) => {
    number += 1;
    const [id] = await ids(
      `INSERT INTO crew_action (name, persona_version, day, number, planned_for, act, seed)
       VALUES ($1, $5, current_date, $2, now(), $3, $4) RETURNING id`,
      [member.name, number, name, seed, persona],
    );
    const taken = await journal.take();
    if (taken?.id !== id) throw new Error('another act was due');
    await service.perform(taken!);
    const { rows } = await client.query<JournalRow>('SELECT * FROM crew_action WHERE id = $1', [
      id,
    ]);
    return rows[0]!;
  };

  const identity = app.get(IdentityService);
  return {
    as: async (person, method, url, body) => {
      const found = await identity.userById(person.id);
      // As the session of one of the crew reads: it has no address to confirm (T-2454).
      const user =
        found !== null && crew.some((one) => one.id === person.id)
          ? { ...found, email_verified: true }
          : found;
      const real = identity.authenticate.bind(identity);
      identity.authenticate = () => Promise.resolve(user);
      try {
        const payload = body === undefined ? {} : { payload: body };
        return await app.inject({ method, url, ...payload });
      } finally {
        identity.authenticate = real;
      }
    },
    client,
    app,
    journal,
    model,
    match,
    story: story!,
    people: Object.fromEntries(
      NAMES.map((name, n) => [name, { id: people[n]!, username: usernames[n]! }]),
    ) as CrewSite['people'],
    crew: crew as CrewSite['crew'],
    act,
    acts: async (member, name, seeds) => {
      const rows: JournalRow[] = [];
      for (let n = 0; n < seeds; n += 1) rows.push(await act(member, name, `spec-${String(n)}`));
      return rows;
    },
    ids,
    close: async () => {
      await app.close();
      await client.query('ROLLBACK').catch(() => undefined);
      client.release();
      await real.end();
    },
  };
}
