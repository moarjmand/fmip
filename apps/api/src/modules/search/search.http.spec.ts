import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { ApiError, SearchResponse } from '@fmip/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseModule, PG_POOL } from '../../database/database.module';
import { DEFAULT_IDENTITY_OPTIONS, IDENTITY_OPTIONS } from '../identity/identity.service';
import { SearchModule } from './search.module';

// Search against the real schema: temporary entities with aliases, a
// transliteration, a misspelling and an accented name. Acceptance: aliases
// and common spellings match. Names carry a run suffix so parallel suites
// never see each other's rows.
const DATABASE_URL = process.env.DATABASE_URL;

const ENGLAND = '00000000-0000-4000-8000-000000000101';
// Digits only (T-1985). pg_trgm keeps a digit inside its word, so every
// trigram the suffix touches holds a digit, and a query written without the
// suffix (all of them here are letters) shares none with it: the scores below
// are the name's alone. In base 36, a suffix starting "te" gave "tesrovic"
// 0.556 against "Testović" instead of 0.5.
const RUN = `${String(Date.now()).slice(-8)}${process.pid}`;
const TEAM = randomUUID();
const OTHER_TEAM = randomUUID();
const COMPETITION = randomUUID();
const PERSON = randomUUID();
// Stored in full, with the feed's short form kept as an alias (T-1398).
const NAMED = randomUUID();

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('entity search', () => {
  let app: NestFastifyApplication;
  let pool: Pool;

  const search = async (query: string): Promise<SearchResponse> => {
    const response = await app.inject({ method: 'GET', url: `/search?${query}` });
    expect(response.statusCode).toBe(200);
    return response.json() as SearchResponse;
  };
  const OURS: string[] = [TEAM, OTHER_TEAM, COMPETITION, PERSON, NAMED];
  const ours = (r: SearchResponse) => r.results.filter((x) => OURS.includes(x.id));

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [DatabaseModule, SearchModule],
    })
      // Identity only reads the session here; the secret is the test's own.
      .overrideProvider(IDENTITY_OPTIONS)
      .useValue({ ...DEFAULT_IDENTITY_OPTIONS, sessionSecret: 'test-secret-'.repeat(4) })
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    pool = new Pool({ connectionString: DATABASE_URL });

    await pool.query(
      `INSERT INTO team (id, name, short_name, code, kind, gender, country_id) VALUES
         ($1, $3, 'ZBR', 'ZBF', 'club', 'men', $5),
         ($2, $4, NULL, NULL, 'club', 'men', $5)`,
      [TEAM, OTHER_TEAM, `Zebrafish Athletic ${RUN}`, `Zebulon Rovers ${RUN}`, ENGLAND],
    );
    await pool.query(
      `INSERT INTO competition (id, country_id, name, short_name, kind, scope, gender)
       VALUES ($1, $2, $3, 'ZQL', 'league', 'domestic', 'men')`,
      [COMPETITION, ENGLAND, `Zebra Quarterly League ${RUN}`],
    );
    await pool.query(`INSERT INTO person (id, full_name, known_as) VALUES ($1, $2, NULL)`, [
      PERSON,
      `Zlatko Testović ${RUN}`,
    ]);
    await pool.query(`INSERT INTO person (id, full_name, known_as) VALUES ($1, $2, NULL)`, [
      NAMED,
      `Quillon Ravensworth${RUN}`,
    ]);
    await pool.query(
      `INSERT INTO entity_alias (entity_type, entity_id, alias, language, kind, source)
       VALUES ('person', $1, $2, NULL, 'abbreviation', 'api_football')`,
      [NAMED, `Q. Ravensworth${RUN}`],
    );
    await pool.query(
      `INSERT INTO player_spell (person_id, team_id, start_date, end_date) VALUES ($1, $2, DATE '2025-07-01', NULL)`,
      [PERSON, TEAM],
    );
    await pool.query(
      `INSERT INTO entity_alias (entity_type, entity_id, alias, language, kind, source) VALUES
         ('team', $1, 'The Zebras', 'en', 'alias', 'test'),
         ('team', $1, 'Zebrafisch', NULL, 'misspelling', 'test'),
         ('team', $1, 'گورخرماهی', 'fa', 'transliteration', 'test'),
         ('competition', $2, 'Zebra League', NULL, 'abbreviation', 'test'),
         ('person', $3, 'Zlatko T', NULL, 'abbreviation', 'test')`,
      [TEAM, COMPETITION, PERSON],
    );
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM entity_alias WHERE entity_id = ANY($1::uuid[])`, [
      [TEAM, OTHER_TEAM, COMPETITION, PERSON, NAMED],
    ]);
    await pool.query(`DELETE FROM player_spell WHERE person_id = $1`, [PERSON]);
    await pool.query(`DELETE FROM person WHERE id = ANY($1::uuid[])`, [[PERSON, NAMED]]);
    await pool.query(`DELETE FROM competition WHERE id = $1`, [COMPETITION]);
    await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [[TEAM, OTHER_TEAM]]);
    await pool.end();
    await app.close();
  });

  it('finds an entity by an alias, a misspelling and a transliteration, naming the canonical name', async () => {
    for (const q of ['the zebras', 'zebrafisch', 'گورخرماهی']) {
      const results = ours(await search(`q=${encodeURIComponent(q)}`));
      expect(results[0]).toMatchObject({
        type: 'team',
        id: TEAM,
        name: `Zebrafish Athletic ${RUN}`,
        matched_on: 'alias',
        secondary: 'England',
      });
      expect(results[0]!.alias).not.toBeNull();
      // Its crest from our own origin, or said not supplied (T-1617).
      expect(results[0]!.image).toEqual({ coverage: 'not_supplied', url: null });
    }
  });

  it('matches names with accents folded, by prefix and by short name or code', async () => {
    const accentless = ours(await search('q=testovic'));
    expect(accentless[0]).toMatchObject({ type: 'person', id: PERSON, matched_on: 'name' });
    expect(accentless[0]!.secondary).toBe(`Zebrafish Athletic ${RUN}`);

    const prefix = ours(await search('q=zebrafish'));
    expect(prefix[0]).toMatchObject({ type: 'team', id: TEAM, matched_on: 'name', score: 1 });

    expect(ours(await search('q=zbr'))[0]).toMatchObject({ id: TEAM });
    expect(ours(await search('q=zql'))[0]).toMatchObject({ id: COMPETITION, type: 'competition' });
  });

  it('reads a per cent sign and an underscore as themselves, never as any letters (T-2406)', async () => {
    // As wildcards each of these would start "Zebrafish Athletic".
    for (const q of ['z%', 'z_b', '%ebrafish', '％ebrafish'])
      expect(
        ours(await search(`q=${encodeURIComponent(q)}`)).filter((r) => r.score === 1),
        q,
      ).toEqual([]);
    expect(ours(await search('q=zebrafish'))[0]).toMatchObject({ id: TEAM, score: 1 });
  });

  it('ranks the closer name first, keeps one row per entity and honours the type filter', async () => {
    const both = ours(await search(`q=${encodeURIComponent('zeb')}`));
    const ids = both.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining([TEAM, OTHER_TEAM, COMPETITION]));

    const teamsOnly = ours(await search('q=zebra&types=team'));
    expect(teamsOnly.every((r) => r.type === 'team')).toBe(true);
    expect(teamsOnly.map((r) => r.id)).toContain(TEAM);

    const limited = await search('q=zeb&limit=1');
    expect(limited.results).toHaveLength(1);
  });

  it('puts the exact name before names that only contain it (T-1481)', async () => {
    const exact = randomUUID();
    const longer = randomUUID();
    await pool.query(
      `INSERT INTO team (id, name, short_name, code, kind, gender, country_id) VALUES
         ($1, $3, NULL, NULL, 'club', 'men', $5),
         ($2, $4, NULL, NULL, 'club', 'men', $5)`,
      [exact, longer, `Quokkaton${RUN}`, `AAA Quokkaton${RUN}`, ENGLAND],
    );
    try {
      const found = (await search(`q=${encodeURIComponent(`quokkaton${RUN}`)}&types=team`)).results
        .map((r) => r.id)
        .filter((id) => id === exact || id === longer);
      // Alphabetically "AAA ..." would come first; both score 1 on the word.
      expect(found).toEqual([exact, longer]);
    } finally {
      await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [[exact, longer]]);
    }
  });

  it('orders people who match equally by their line-ups, before an exact namesake; teams still lead (T-1851)', async () => {
    const team = randomUUID();
    const club = randomUUID();
    const famous = randomUUID();
    const known = randomUUID();
    const namesake = randomUUID();
    const name = `Wombatwick${RUN}`;
    await pool.query(
      `INSERT INTO team (id, name, short_name, code, kind, gender, country_id)
       VALUES ($1, $2, NULL, NULL, 'club', 'men', $4), ($3, $5, NULL, NULL, 'club', 'men', $4)`,
      // "Zz ..." sorts after every person by name: it leads only as a team.
      [team, name, club, ENGLAND, `Zz ${name}`],
    );
    await pool.query(
      `INSERT INTO person (id, full_name, known_as) VALUES
         ($1, $4, NULL), ($2, $5, NULL), ($3, $6, NULL)`,
      [famous, known, namesake, `Lionel ${name}`, `Rayane ${name}`, name],
    );
    // Two line-ups for the famous one, one for the next, none for the namesake.
    const { rows } = await pool.query<{ id: string }>(
      `SELECT id FROM fixture_participant ORDER BY id LIMIT 2`,
    );
    expect(rows).toHaveLength(2);
    await pool.query(
      `INSERT INTO lineup (participant_id, person_id, role) VALUES
         ($1, $3, 'starter'), ($2, $3, 'bench'), ($1, $4, 'starter')`,
      [rows[0]!.id, rows[1]!.id, famous, known],
    );
    try {
      const q = encodeURIComponent(name.toLowerCase());
      const ids: string[] = [team, club, famous, known, namesake];
      const found = (await search(`q=${q}&types=team,person&limit=25`)).results
        .map((r) => r.id)
        .filter((id) => ids.includes(id));
      // All five score 1; by name alone the namesake would lead the people.
      expect(found).toEqual([team, club, famous, known, namesake]);
      // A short page keeps both clubs: well-known players never push a team out
      // (review round 1).
      const short = (await search(`q=${q}&types=team,person&limit=2`)).results.map((r) => r.id);
      expect(short).toEqual([team, club]);
      // One place left for people: the famous one takes it (the line-ups are
      // counted exactly when a person can still reach the page, review round 2).
      const three = (await search(`q=${q}&types=team,person&limit=3`)).results.map((r) => r.id);
      expect(three).toEqual([team, club, famous]);
    } finally {
      await pool.query(`DELETE FROM lineup WHERE person_id = ANY($1::uuid[])`, [[famous, known]]);
      await pool.query(`DELETE FROM person WHERE id = ANY($1::uuid[])`, [
        [famous, known, namesake],
      ]);
      await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [[team, club]]);
    }
  });

  it("names each team's domestic league and ground, and says when it holds neither (T-1803)", async () => {
    const season = randomUUID();
    const stage = randomUUID();
    const venue = randomUUID();
    const match = randomUUID();
    await pool.query(
      `INSERT INTO season (id, competition_id, label, start_date, end_date, is_current)
       VALUES ($1, $2, '2026/27', DATE '2026-08-01', DATE '2027-05-31', true)`,
      [season, COMPETITION],
    );
    await pool.query(
      `INSERT INTO stage (id, season_id, name, kind, sort_order) VALUES ($1, $2, 'Regular season', 'league', 1)`,
      [stage, season],
    );
    await pool.query(`INSERT INTO venue (id, name, city) VALUES ($1, $2, 'Zebraton')`, [
      venue,
      `Zebra Park ${RUN}`,
    ]);
    await pool.query(
      `INSERT INTO fixture (id, season_id, stage_id, kickoff_at, status, venue_id)
       VALUES ($1, $2, $3, TIMESTAMPTZ '2026-09-01T15:00:00Z', 'finished', $4)`,
      [match, season, stage, venue],
    );
    await pool.query(
      `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
      [match, TEAM, OTHER_TEAM],
    );
    try {
      const found = ours(await search('q=zeb&types=team,person&limit=25'));
      const league = { id: COMPETITION, name: `Zebra Quarterly League ${RUN}` };
      // No ground recorded for the team: the one its home match names (D-209).
      expect(found.find((r) => r.id === TEAM)?.team_context).toEqual({
        league,
        ground: { id: venue, name: `Zebra Park ${RUN}`, city: 'Zebraton' },
      });
      // Its only match is away: a league, and no ground on record.
      expect(found.find((r) => r.id === OTHER_TEAM)?.team_context).toEqual({
        league,
        ground: null,
      });
      // A person carries no team context ("zeb" does not reach "Zlatko", so ask by name).
      const person = ours(await search('q=zlatko&types=person')).find((r) => r.id === PERSON);
      expect(person).toBeDefined();
      expect(person).not.toHaveProperty('team_context');
    } finally {
      await pool.query(`DELETE FROM fixture_participant WHERE fixture_id = $1`, [match]);
      await pool.query(`DELETE FROM fixture WHERE id = $1`, [match]);
      await pool.query(`DELETE FROM venue WHERE id = $1`, [venue]);
      await pool.query(`DELETE FROM stage WHERE id = $1`, [stage]);
      await pool.query(`DELETE FROM season WHERE id = $1`, [season]);
    }
  });

  it('finds a person stored in full by the short form the feed printed, kept as an alias (T-1398)', async () => {
    const results = ours(await search(`q=${encodeURIComponent(`Q. Ravensworth${RUN}`)}`));
    expect(results[0]).toMatchObject({
      type: 'person',
      id: NAMED,
      name: `Quillon Ravensworth${RUN}`,
      matched_on: 'alias',
    });
  });

  it('finds a near miss below the trigram default, and leaves that threshold on the pool alone (T-1842)', async () => {
    // "tesrovic" against "Testović": word similarity 0.5, under pg_trgm's
    // default 0.6 and over MIN_SIMILARITY, so only the transaction's own
    // threshold lets the index narrowing keep it.
    const found = ours(await search('q=tesrovic&types=person'));
    expect(found[0]).toMatchObject({ type: 'person', id: PERSON, score: 0.5 });
    // SET LOCAL ended with the search's transaction: the pool's next client,
    // the one just released, is back at the default.
    const appPool = app.get<Pool>(PG_POOL);
    const { rows } = await appPool.query<{ t: string }>(
      `SELECT current_setting('pg_trgm.word_similarity_threshold') AS t`,
    );
    expect(Number(rows[0]!.t)).toBe(0.6);
  });

  it('keeps a match of exactly the threshold, as the score does (T-1842, review round 1)', async () => {
    // "abcdefghijklmnopqrs" against "Abcdefghi": word similarity 9/20, a real
    // the score's `>= 0.45` keeps; `<%` must keep it too.
    const edge = randomUUID();
    await pool.query(`INSERT INTO person (id, full_name, known_as) VALUES ($1, $2, NULL)`, [
      edge,
      `Abcdefghi ${RUN}`,
    ]);
    try {
      const found = (await search('q=abcdefghijklmnopqrs&types=person&limit=25')).results.find(
        (r) => r.id === edge,
      );
      expect(found).toMatchObject({ type: 'person', score: 0.45 });
    } finally {
      await pool.query(`DELETE FROM person WHERE id = $1`, [edge]);
    }
  });

  it('names a club’s country in the reader’s language, and never sends its id (T-2014)', async () => {
    const club = randomUUID();
    await pool.query(
      `INSERT INTO team (id, name, kind, gender, country_id)
       VALUES ($1, $2, 'club', 'men', (SELECT id FROM country WHERE code = 'IRN'))`,
      [club, `Zagheh Sepid ${RUN}`],
    );
    try {
      const of = async (locale: string) =>
        (
          await search(`q=${encodeURIComponent(`Zagheh Sepid ${RUN}`)}&locale=${locale}`)
        ).results.find((r) => r.id === club);
      const en = await of('en');
      expect(en?.secondary).toBe('Iran');
      expect(en).not.toHaveProperty('secondary_country_id');
      const fa = await of('fa');
      expect(fa?.secondary).toBe('ایران');
      expect(fa).not.toHaveProperty('secondary_country_id');
      // A person's secondary is their club, not a country: left as stored.
      const person = ours(await search('q=testovic&locale=fa'))[0];
      expect(person?.secondary).toBe(`Zebrafish Athletic ${RUN}`);
    } finally {
      await pool.query(`DELETE FROM team WHERE id = $1`, [club]);
    }
  });

  it('answers an empty list for nothing like it, and 400 for a bad request', async () => {
    expect(ours(await search('q=quokka'))).toEqual([]);
    const short = await app.inject({ method: 'GET', url: '/search?q=z' });
    expect(short.statusCode).toBe(400);
    expect((short.json() as ApiError).fields?.q).toBeTruthy();
    expect((await app.inject({ method: 'GET', url: '/search?q=zeb&types=match' })).statusCode).toBe(
      400,
    );
  });
});
