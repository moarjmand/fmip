import { randomUUID } from 'node:crypto';
import type { NormalisedLineup, NormalisedLineupPlayer } from '@fmip/ingestion';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IngestStore, type RefResolver } from './ingest-store';

/**
 * A line-up place whose player nobody has identified (T-2015, D-485,
 * aud-2026-12-03-07). The store used to skip him, so the side showed ten
 * starters with no word why. Against the database: the place is kept in
 * `lineup_unidentified` by the provider's name, never as a person; a
 * placeholder label or a player set aside is still no place; the next answer
 * that resolves him moves him to `lineup` and his place goes; an empty answer
 * removes nothing.
 */
const DATABASE_URL = process.env.DATABASE_URL;

const PL_2025 = '00000000-0000-4000-8000-000000000302';
const ENGLAND = '00000000-0000-4000-8000-000000000101';

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'line-up places not yet identified',
  () => {
    let pool: Pool;
    const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-6);
    const teams = { home: randomUUID(), away: randomUUID() };
    const known = randomUUID();
    const later = randomUUID();
    const fixture = randomUUID();
    let participants: { home: string; away: string };
    let resolveLater = false;

    const resolver: RefResolver = {
      resolve: (ref) =>
        Promise.resolve(
          ref.externalId === '11'
            ? { kind: 'resolved', internalId: known }
            : ref.externalId === '77' && resolveLater
              ? { kind: 'resolved', internalId: later }
              : ref.externalId === '99'
                ? { kind: 'ignored' }
                : { kind: 'queued' },
        ),
      link: () => Promise.resolve({ kind: 'linked' }),
    };

    const player = (
      externalId: string,
      name: string,
      shirtNumber: number,
      role: 'starter' | 'bench' = 'starter',
    ): NormalisedLineupPlayer => ({
      externalId,
      name,
      role,
      shirtNumber,
      position: role === 'starter' ? 'forward' : null,
      isCaptain: false,
      grid: null,
    });
    const answer = (home: NormalisedLineupPlayer[]): NormalisedLineup => ({
      fixtureExternalId: 'x',
      home: { formation: null, coach: null, kitColour: null, players: home },
      away: { formation: null, coach: null, kitColour: null, players: [] },
    });

    async function places(): Promise<unknown[]> {
      const { rows } = await pool.query(
        `SELECT provider, external_id, name, role, shirt_number, position
           FROM lineup_unidentified WHERE participant_id = $1 ORDER BY external_id`,
        [participants.home],
      );
      return rows;
    }
    async function listed(): Promise<string[]> {
      const { rows } = await pool.query<{ person_id: string }>(
        `SELECT person_id FROM lineup WHERE participant_id = $1 ORDER BY shirt_number`,
        [participants.home],
      );
      return rows.map((r) => r.person_id);
    }

    beforeAll(async () => {
      pool = new Pool({ connectionString: DATABASE_URL });
      for (const [key, id] of Object.entries(teams)) {
        await pool.query(
          `INSERT INTO team (id, country_id, name, kind, gender) VALUES ($1, $2, $3, 'club', 'men')`,
          [id, ENGLAND, `T-2015 ${key} ${RUN}`],
        );
      }
      await pool.query(`INSERT INTO person (id, full_name) VALUES ($1, $3), ($2, $4)`, [
        known,
        later,
        `T-2015 known ${RUN}`,
        `T-2015 later ${RUN}`,
      ]);
      await pool.query(
        `INSERT INTO fixture (id, season_id, kickoff_at, status)
           VALUES ($1, $2, timestamptz '2025-08-16T14:00:00Z', 'finished')`,
        [fixture, PL_2025],
      );
      const { rows } = await pool.query<{ id: string; side: 'home' | 'away' }>(
        `INSERT INTO fixture_participant (fixture_id, team_id, side)
           VALUES ($1, $2, 'home'), ($1, $3, 'away') RETURNING id, side`,
        [fixture, teams.home, teams.away],
      );
      const of = (side: string) => rows.find((r) => r.side === side)?.id ?? '';
      participants = { home: of('home'), away: of('away') };
    });

    afterAll(async () => {
      if (pool === undefined) return;
      await pool.query(`DELETE FROM fixture WHERE id = $1`, [fixture]);
      await pool.query(`DELETE FROM person WHERE id = ANY($1::uuid[])`, [[known, later]]);
      await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [Object.values(teams)]);
      await pool.end();
    });

    it('keeps an unresolved player’s place by his name; a placeholder or a set-aside id is none', async () => {
      const store = new IngestStore(pool, resolver);
      const write = await store.saveLineup(
        'api_football',
        fixture,
        answer([
          player('11', 'Known Player', 1),
          player('77', 'Dani Martínez', 9),
          player('4242', 'Trialist', 19),
          player('99', 'Set Aside', 20, 'bench'),
        ]),
      );
      // Still queued for a reviewer, as before.
      expect(write.unresolved).toEqual(['person:77']);
      expect(await listed()).toEqual([known]);
      expect(await places()).toEqual([
        {
          provider: 'api_football',
          external_id: '77',
          name: 'Dani Martínez',
          role: 'starter',
          shirt_number: 9,
          position: 'forward',
        },
      ]);
    });

    it('an empty answer removes nothing; the same answer again changes nothing', async () => {
      const store = new IngestStore(pool, resolver);
      await store.saveLineup('api_football', fixture, answer([]));
      expect(await places()).toHaveLength(1);
      const again = await store.saveLineup(
        'api_football',
        fixture,
        answer([player('11', 'Known Player', 1), player('77', 'Dani Martínez', 9)]),
      );
      expect(again.changed).toBe(0);
      expect(await places()).toHaveLength(1);
    });

    it('once he is identified, the next answer lists him and his place goes', async () => {
      resolveLater = true;
      const store = new IngestStore(pool, resolver);
      await store.saveLineup(
        'api_football',
        fixture,
        answer([player('11', 'Known Player', 1), player('77', 'Dani Martínez', 9)]),
      );
      expect(await listed()).toEqual([known, later]);
      expect(await places()).toEqual([]);
    });

    // A match whose line-ups were filed under each other's team is turned
    // round by `align_lineup_sides` (T-1628, D-294); its places not yet
    // identified are the same lists' and go with them (T-2015, D-485).
    it('a turned match takes its places not yet identified with its line-ups', async () => {
      const people = { a1: randomUUID(), a2: randomUUID(), b1: randomUUID(), b2: randomUUID() };
      const matches = { earlier: randomUUID(), turned: randomUUID() };
      try {
        await pool.query(
          `INSERT INTO person (id, full_name)
           SELECT id, 'T-2015 turned ' || $2 FROM unnest($1::uuid[]) AS id`,
          [Object.values(people), RUN],
        );
        const sides: Record<string, { home: string; away: string }> = {};
        for (const [key, id] of Object.entries(matches)) {
          await pool.query(
            `INSERT INTO fixture (id, season_id, kickoff_at, status)
               VALUES ($1, $2, timestamptz '2025-09-01T14:00:00Z' + make_interval(days => $3), 'finished')`,
            [id, PL_2025, key === 'earlier' ? 0 : 7],
          );
          const { rows } = await pool.query<{ id: string; side: 'home' | 'away' }>(
            `INSERT INTO fixture_participant (fixture_id, team_id, side)
               VALUES ($1, $2, 'home'), ($1, $3, 'away') RETURNING id, side`,
            [id, teams.home, teams.away],
          );
          const of = (side: string) => rows.find((r) => r.side === side)?.id ?? '';
          sides[key] = { home: of('home'), away: of('away') };
        }
        const put = (participant: string, person: string, shirt: number) =>
          pool.query(
            `INSERT INTO lineup (participant_id, person_id, role, shirt_number)
             VALUES ($1, $2, 'starter', $3)`,
            [participant, person, shirt],
          );
        // Earlier: each club's own players.
        await put(sides.earlier!.home, people.a1, 1);
        await put(sides.earlier!.home, people.a2, 2);
        await put(sides.earlier!.away, people.b1, 1);
        await put(sides.earlier!.away, people.b2, 2);
        // The turned match: each list under the other club, with one place
        // not yet identified in the away club's list (filed under home).
        await put(sides.turned!.home, people.b1, 1);
        await put(sides.turned!.home, people.b2, 2);
        await put(sides.turned!.away, people.a1, 1);
        await put(sides.turned!.away, people.a2, 2);
        await pool.query(
          `INSERT INTO lineup_unidentified (participant_id, provider, external_id, name, role, shirt_number)
           VALUES ($1, 'api_football', 'T2015-turn', 'Away Unknown', 'starter', 9)`,
          [sides.turned!.home],
        );

        const { rows } = await pool.query<{ turned: number; lineup_rows: number }>(
          `SELECT turned, lineup_rows FROM align_lineup_sides(ARRAY[$1::uuid])`,
          [matches.turned],
        );
        // Four line-up rows and the one place.
        expect(rows[0]).toEqual({ turned: 1, lineup_rows: 5 });
        const { rows: moved } = await pool.query<{ participant_id: string; name: string }>(
          `SELECT participant_id, name FROM lineup_unidentified
            WHERE participant_id = ANY($1::uuid[])`,
          [[sides.turned!.home, sides.turned!.away]],
        );
        expect(moved).toEqual([{ participant_id: sides.turned!.away, name: 'Away Unknown' }]);
      } finally {
        await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [
          Object.values(matches),
        ]);
        await pool.query(`DELETE FROM person WHERE id = ANY($1::uuid[])`, [Object.values(people)]);
      }
    });
  },
);
