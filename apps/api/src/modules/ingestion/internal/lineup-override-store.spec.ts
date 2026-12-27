import { randomUUID } from 'node:crypto';
import type {
  NormalisedIncident,
  NormalisedLineup,
  NormalisedLineupPlayer,
  NormalisedPlayerStat,
  Side,
} from '@fmip/ingestion';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IngestStore, type RefResolver } from './ingest-store';

/**
 * An editor's line-up rules applied by ingestion (T-2189, D-533), against the
 * database. The provider files Al-Wahda's no. 68 under Al-Wasl's goalkeeper's
 * id: here `500` names W (the goalkeeper) by our mapping, and a rule says that
 * on one side it is R. Everything runs in one transaction, rolled back at the
 * end, so the rules (which are never deleted) and the merge leave nothing.
 */
const DATABASE_URL = process.env.DATABASE_URL;

const PL_2024 = '00000000-0000-4000-8000-000000000301';
const PL_2025 = '00000000-0000-4000-8000-000000000302';
const ENGLAND = '00000000-0000-4000-8000-000000000101';

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'line-up overrides in ingestion (T-2189)',
  () => {
    let client: pg.Client;
    let store: IngestStore;
    const asked: string[] = [];
    const id = {
      editor: '',
      home: randomUUID(),
      away: randomUUID(),
      w: randomUUID(),
      r: randomUUID(),
      k: randomUUID(),
      a: randomUUID(),
      m: randomUUID(),
      s: randomUUID(),
    };

    /** Five players of each club, each with two earlier line-ups for it (T-2192). */
    const squads = {
      home: ['21', '22', '23', '24', '25'],
      away: ['31', '32', '33', '34', '35'],
      ids: {} as Record<string, string>,
    };
    for (const externalId of [...squads.home, ...squads.away])
      squads.ids[externalId] = randomUUID();
    /** Three players of each club with no other line-up anywhere (rev-2026-12-20-14). */
    const unknowns = { home: ['41', '42', '43'], away: ['51', '52', '53'] };
    for (const externalId of [...unknowns.home, ...unknowns.away]) {
      squads.ids[externalId] = randomUUID();
    }

    const resolver: RefResolver = {
      resolve: (ref) => {
        asked.push(ref.externalId);
        const known: Record<string, string> = {
          '500': id.w,
          '11': id.k,
          '12': id.a,
          ...squads.ids,
        };
        const internalId = known[ref.externalId];
        return Promise.resolve(
          internalId === undefined ? { kind: 'queued' } : { kind: 'resolved', internalId },
        );
      },
      link: () => Promise.resolve({ kind: 'linked' }),
    };

    const player = (
      externalId: string,
      shirtNumber: number | null,
      role: 'starter' | 'bench' = 'starter',
    ): NormalisedLineupPlayer => ({
      externalId,
      name: `Player ${externalId}`,
      role,
      shirtNumber,
      position: null,
      isCaptain: false,
      grid: null,
    });
    const side = (players: NormalisedLineupPlayer[]) => ({
      formation: null,
      coach: null,
      kitColour: null,
      players,
    });
    const answer = (
      home: NormalisedLineupPlayer[],
      away: NormalisedLineupPlayer[] = [],
    ): NormalisedLineup => ({ fixtureExternalId: 'x', home: side(home), away: side(away) });

    /** A match of our two clubs, and its participants by side. */
    async function match(season = PL_2025) {
      const fixture = randomUUID();
      await client.query(
        `INSERT INTO fixture (id, season_id, kickoff_at, status)
         VALUES ($1, $2, timestamptz '2025-09-20T14:00:00Z', 'finished')`,
        [fixture, season],
      );
      const { rows } = await client.query<{ id: string; side: Side }>(
        `INSERT INTO fixture_participant (fixture_id, team_id, side)
         VALUES ($1, $2, 'home'), ($1, $3, 'away') RETURNING id, side`,
        [fixture, id.home, id.away],
      );
      const of = (s: Side) => rows.find((r) => r.side === s)?.id ?? '';
      return { fixture, home: of('home'), away: of('away') };
    }

    async function rule(fields: {
      kind: 'person' | 'drop' | 'add';
      participant?: string;
      team?: string;
      season?: string;
      externalId?: string;
      person?: string;
      role?: 'starter' | 'bench';
      shirt?: number;
    }): Promise<string> {
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO lineup_override
           (provider, kind, participant_id, team_id, season_id, external_id, person_id,
            role, shirt_number, reason, created_by)
         VALUES ('api_football', $1, $2, $3, $4, $5, $6, $7, $8, 'T-2189 test', $9)
         RETURNING id`,
        [
          fields.kind,
          fields.participant ?? null,
          fields.team ?? null,
          fields.season ?? null,
          fields.externalId ?? null,
          fields.person ?? null,
          fields.role ?? null,
          fields.shirt ?? null,
          id.editor,
        ],
      );
      return rows[0]?.id ?? '';
    }

    async function release(rule: string): Promise<void> {
      await client.query(
        `UPDATE lineup_override
            SET released_at = now(), released_by = $2, release_reason = 'T-2189 test'
          WHERE id = $1`,
        [rule, id.editor],
      );
    }

    async function lineup(participant: string) {
      const { rows } = await client.query<{ person_id: string; shirt_number: number | null }>(
        `SELECT person_id, shirt_number FROM lineup WHERE participant_id = $1
          ORDER BY shirt_number NULLS LAST, person_id`,
        [participant],
      );
      return rows.map((r) => [r.person_id, r.shirt_number]);
    }

    async function unidentified(participant: string): Promise<number> {
      const { rows } = await client.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM lineup_unidentified WHERE participant_id = $1`,
        [participant],
      );
      return rows[0]?.n ?? -1;
    }

    beforeAll(async () => {
      client = new pg.Client({ connectionString: DATABASE_URL });
      await client.connect();
      await client.query('BEGIN');
      // The store's own transaction (the line-up lock, T-2189) becomes a
      // savepoint of this one, so the whole spec still rolls back.
      const inner = {
        query: (text: string, values?: unknown[]) =>
          client.query(
            text === 'BEGIN'
              ? 'SAVEPOINT store'
              : text === 'COMMIT'
                ? 'RELEASE SAVEPOINT store'
                : text === 'ROLLBACK'
                  ? 'ROLLBACK TO SAVEPOINT store'
                  : text,
            values,
          ),
        release: () => undefined,
      };
      const pool = {
        query: (text: string, values?: unknown[]) => client.query(text, values),
        connect: () => Promise.resolve(inner),
      };
      store = new IngestStore(pool as unknown as pg.Pool, resolver);
      const RUN = randomUUID().slice(0, 8);
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO user_account
           (username, display_name, email, country_id, preferred_language, timezone,
            accepted_rules_at, email_verified_at)
         VALUES ($1, 'T-2189 Editor', $2, $3, 'en', 'UTC', now(), now()) RETURNING id`,
        [`lo${RUN}`, `lo${RUN}@example.test`, ENGLAND],
      );
      id.editor = rows[0]?.id ?? '';
      await client.query(
        `INSERT INTO team (id, country_id, name, kind, gender)
         VALUES ($1, $3, $4, 'club', 'men'), ($2, $3, $5, 'club', 'men')`,
        [id.home, id.away, ENGLAND, `T-2189 Al-Wahda ${RUN}`, `T-2189 Al-Wasl ${RUN}`],
      );
      for (const [key, person] of Object.entries(id)) {
        if (key === 'editor' || key === 'home' || key === 'away') continue;
        await client.query(`INSERT INTO person (id, full_name) VALUES ($1, $2)`, [
          person,
          `T-2189 ${key} ${RUN}`,
        ]);
      }
      for (const [externalId, person] of Object.entries(squads.ids)) {
        await client.query(`INSERT INTO person (id, full_name) VALUES ($1, $2)`, [
          person,
          `T-2192 ${externalId} ${RUN}`,
        ]);
      }
      // Their earlier matches, each club's players on its own side, so
      // `align_lineup_sides` can tell an answer filed the wrong way round.
      for (let n = 0; n < 2; n += 1) {
        const earlier = await match(PL_2024);
        for (const [participant, keys] of [
          [earlier.home, squads.home],
          [earlier.away, squads.away],
        ] as const) {
          for (const [index, key] of keys.entries()) {
            await client.query(
              `INSERT INTO lineup (participant_id, person_id, role, shirt_number)
               VALUES ($1, $2, 'starter', $3)`,
              [participant, squads.ids[key], index + 1],
            );
          }
        }
      }
    });

    afterAll(async () => {
      if (client === undefined) return;
      await client.query('ROLLBACK');
      await client.end();
    });

    it('maps an id by a match rule, keeps it on the next ask, and gives the feed back on release', async () => {
      const m = await match();
      const rule500 = await rule({
        kind: 'person',
        participant: m.home,
        externalId: '500',
        person: id.r,
      });
      asked.length = 0;
      const feed = answer([player('500', 68), player('11', 1)]);
      await store.saveLineup('api_football', m.fixture, feed);
      expect(await lineup(m.home)).toEqual([
        [id.k, 1],
        [id.r, 68],
      ]);
      // The ruled id never reached the resolver, and the side is recorded as one
      // the rule was applied on (for a release).
      expect(asked).toEqual(['11']);
      const { rows: applied } = await client.query(
        `SELECT participant_id FROM lineup_override_applied WHERE override_id = $1`,
        [rule500],
      );
      expect(applied).toEqual([{ participant_id: m.home }]);
      await store.saveLineup('api_football', m.fixture, feed);
      expect(await lineup(m.home)).toEqual([
        [id.k, 1],
        [id.r, 68],
      ]);

      await release(rule500);
      await store.saveLineup('api_football', m.fixture, feed);
      expect(await lineup(m.home)).toEqual([
        [id.k, 1],
        [id.w, 68],
      ]);
    });

    it('drops an id: no row, no unidentified place, no gap reported', async () => {
      const m = await match();
      await rule({ kind: 'drop', participant: m.home, externalId: '500' });
      const write = await store.saveLineup(
        'api_football',
        m.fixture,
        answer([player('500', 68), player('11', 1)]),
      );
      expect(await lineup(m.home)).toEqual([[id.k, 1]]);
      expect(await unidentified(m.home)).toBe(0);
      expect(write.unresolved).toEqual([]);
    });

    it('places an id nobody has mapped, with no queue entry and no unidentified place', async () => {
      const m = await match();
      await rule({ kind: 'person', participant: m.home, externalId: '600', person: id.r });
      asked.length = 0;
      const write = await store.saveLineup(
        'api_football',
        m.fixture,
        answer([player('600', 68), player('11', 1)]),
      );
      expect(await lineup(m.home)).toEqual([
        [id.k, 1],
        [id.r, 68],
      ]);
      expect(asked).not.toContain('600');
      expect(write.unresolved).toEqual([]);
      expect(await unidentified(m.home)).toBe(0);
    });

    it('keeps an added player through an answer without him and an empty one, with his shirt', async () => {
      const m = await match();
      await rule({ kind: 'add', participant: m.home, person: id.a, role: 'bench', shirt: 21 });
      await store.saveLineup('api_football', m.fixture, answer([player('11', 1)]));
      expect(await lineup(m.home)).toEqual([
        [id.k, 1],
        [id.a, 21],
      ]);
      await store.saveLineup('api_football', m.fixture, answer([]));
      expect(await lineup(m.home)).toEqual([
        [id.k, 1],
        [id.a, 21],
      ]);
      // The answer gives his shirt to another player: the added row keeps it,
      // and the same answer again changes nothing (no shirt changing hands).
      await store.saveLineup('api_football', m.fixture, answer([player('11', 21)]));
      expect(await lineup(m.home)).toEqual([
        [id.a, 21],
        [id.k, null],
      ]);
      const again = await store.saveLineup('api_football', m.fixture, answer([player('11', 21)]));
      expect(again.changed).toBe(0);
      // The answer now lists him itself: one row, as the answer gives it.
      await store.saveLineup('api_football', m.fixture, answer([player('11', 1), player('12', 5)]));
      expect(await lineup(m.home)).toEqual([
        [id.k, 1],
        [id.a, 5],
      ]);
    });

    it('applies a club-season rule to its club in its season only, and a match rule over it', async () => {
      await rule({
        kind: 'person',
        team: id.home,
        season: PL_2025,
        externalId: '500',
        person: id.r,
      });
      const m = await match(PL_2025);
      // The same id on both sides: the rule is the home club's.
      await store.saveLineup(
        'api_football',
        m.fixture,
        answer([player('500', 68)], [player('500', 1)]),
      );
      expect(await lineup(m.home)).toEqual([[id.r, 68]]);
      expect(await lineup(m.away)).toEqual([[id.w, 1]]);

      const earlier = await match(PL_2024);
      await store.saveLineup('api_football', earlier.fixture, answer([player('500', 68)]));
      expect(await lineup(earlier.home)).toEqual([[id.w, 68]]);

      const ruled = await match(PL_2025);
      await rule({ kind: 'person', participant: ruled.home, externalId: '500', person: id.k });
      await store.saveLineup('api_football', ruled.fixture, answer([player('500', 68)]));
      expect(await lineup(ruled.home)).toEqual([[id.k, 68]]);

      // The squad reads the club-season rules of the seasons asked, never a match's.
      expect([
        ...(await store.squadOverrides('api_football', id.home, [PL_2025])).entries(),
      ]).toMatchObject([['500', { kind: 'person', personId: id.r }]]);
      expect((await store.squadOverrides('api_football', id.home, [PL_2024])).size).toBe(0);
      expect((await store.squadOverrides('api_football', id.away, [PL_2025])).size).toBe(0);
    });

    it('writes the survivor when the rule’s person has been merged', async () => {
      const m = await match(PL_2024);
      await rule({ kind: 'person', participant: m.home, externalId: '500', person: id.m });
      await client.query(`SELECT merge_person($1, $2, $3, 'T-2189 test: one man')`, [
        id.m,
        id.s,
        id.editor,
      ]);
      await store.saveLineup('api_football', m.fixture, answer([player('500', 68)]));
      expect(await lineup(m.home)).toEqual([[id.s, 68]]);
    });

    it('applies the rule of the incident’s own side to its player and related player; a dropped person is skipped and named', async () => {
      const m = await match(PL_2024);
      await rule({ kind: 'person', participant: m.home, externalId: '500', person: id.r });
      const incident = (
        sequence: number,
        sideOf: Side,
        kind: NormalisedIncident['kind'],
        playerId: string,
        relatedId: string | null,
      ): NormalisedIncident => ({
        fixtureExternalId: 'x',
        sequence,
        minute: 10 + sequence,
        addedTime: null,
        kind,
        side: sideOf,
        player: { externalId: playerId, name: `Player ${playerId}` },
        relatedPlayer:
          relatedId === null ? null : { externalId: relatedId, name: `Player ${relatedId}` },
        detail: null,
        inShootout: false,
      });
      const incidents = [
        incident(1, 'home', 'goal', '500', '11'),
        incident(2, 'home', 'substitution', '11', '500'),
        incident(3, 'away', 'goal', '500', null),
      ];
      const read = async () =>
        (
          await client.query<{ sequence: number; person_id: string; related_person_id: string }>(
            `SELECT sequence, person_id, related_person_id FROM incident
              WHERE fixture_id = $1 ORDER BY sequence`,
            [m.fixture],
          )
        ).rows.map((r) => [r.sequence, r.person_id, r.related_person_id]);

      await store.saveIncidents('api_football', m.fixture, incidents);
      expect(await read()).toEqual([
        [1, id.r, id.k],
        [2, id.k, id.r],
        [3, id.w, null],
      ]);

      await rule({ kind: 'drop', participant: m.away, externalId: '500' });
      const write = await store.saveIncidents('api_football', m.fixture, incidents);
      expect(write.unresolved).toEqual(['person:500']);
      expect(await read()).toEqual([
        [1, id.r, id.k],
        [2, id.k, id.r],
      ]);
    });

    it('applies the rule of the stat’s side to player statistics; a dropped id is skipped quietly', async () => {
      const m = await match(PL_2024);
      await rule({ kind: 'person', participant: m.home, externalId: '500', person: id.r });
      await rule({ kind: 'drop', participant: m.away, externalId: '11' });
      const stat = (sideOf: Side, playerId: string): NormalisedPlayerStat => ({
        side: sideOf,
        player: { externalId: playerId, name: `Player ${playerId}` },
        metric: 'minutes',
        value: 90,
      });
      const write = await store.savePlayerStatistics('api_football', m.fixture, [
        stat('home', '500'),
        stat('away', '500'),
        stat('away', '11'),
      ]);
      expect(write.unresolved).toEqual([]);
      const { rows } = await client.query<{ participant_id: string; person_id: string }>(
        `SELECT participant_id, person_id FROM fixture_player_stat
          WHERE participant_id = ANY($1::uuid[]) ORDER BY person_id`,
        [[m.home, m.away]],
      );
      expect(
        rows.map((r) => [r.participant_id === m.home ? 'home' : 'away', r.person_id]).sort(),
      ).toEqual(
        [
          ['home', id.r],
          ['away', id.w],
        ].sort(),
      );
    });

    const oneIncident = (
      sequence: number,
      sideOf: Side | null,
      kind: NormalisedIncident['kind'],
      playerId: string,
    ): NormalisedIncident => ({
      fixtureExternalId: 'x',
      sequence,
      minute: 10 + sequence,
      addedTime: null,
      kind,
      side: sideOf,
      player: { externalId: playerId, name: `Player ${playerId}` },
      relatedPlayer: null,
      detail: kind === 'var' ? 'goal_cancelled' : null,
      inShootout: false,
    });
    const incidentPeople = async (fixture: string) =>
      (
        await client.query<{ sequence: number; person_id: string | null }>(
          `SELECT sequence, person_id FROM incident WHERE fixture_id = $1 ORDER BY sequence`,
          [fixture],
        )
      ).rows.map((r) => [r.sequence, r.person_id]);

    it('reads an own goal’s scorer by the rule of his own side, not the side it is filed under (T-2192)', async () => {
      const m = await match(PL_2024);
      await rule({ kind: 'person', participant: m.home, externalId: '500', person: id.r });
      // The feed lists 500 on both sides: R for the home club, W for the away club.
      await store.saveLineup(
        'api_football',
        m.fixture,
        answer([player('500', 68), player('11', 1)], [player('500', 1)]),
      );
      expect(await lineup(m.home)).toEqual([
        [id.k, 1],
        [id.r, 68],
      ]);
      expect(await lineup(m.away)).toEqual([[id.w, 1]]);
      await store.saveIncidents('api_football', m.fixture, [
        // The away goalkeeper's own goal, filed under the home side it counts for.
        oneIncident(1, 'home', 'own_goal', '500'),
        // R's own goal, filed under the away side it counts for.
        oneIncident(2, 'away', 'own_goal', '500'),
        // An ordinary goal keeps its own side's rule.
        oneIncident(3, 'home', 'goal', '500'),
      ]);
      expect(await incidentPeople(m.fixture)).toEqual([
        [1, id.w],
        [2, id.r],
        [3, id.r],
      ]);
      // The incidents stay under the sides the feed filed them under.
      const { rows } = await client.query<{ sequence: number; participant_id: string }>(
        `SELECT sequence, participant_id FROM incident WHERE fixture_id = $1 ORDER BY sequence`,
        [m.fixture],
      );
      expect(rows.map((r) => r.participant_id)).toEqual([m.home, m.away, m.home]);
    });

    it('reads an own goal filed under the scorer’s own side by that side’s rule when the line-ups say so (T-2192)', async () => {
      const m = await match(PL_2024);
      await rule({ kind: 'person', participant: m.home, externalId: '500', person: id.r });
      // Only the home side lists 500: W is not in the away line-up.
      await store.saveLineup(
        'api_football',
        m.fixture,
        answer([player('500', 68), player('11', 1)], [player('12', 5)]),
      );
      await store.saveIncidents('api_football', m.fixture, [
        oneIncident(1, 'home', 'own_goal', '500'),
      ]);
      expect(await incidentPeople(m.fixture)).toEqual([[1, id.r]]);
    });

    const minutes = (sideOf: Side, keys: string[]): NormalisedPlayerStat[] =>
      keys.map((key) => ({
        side: sideOf,
        player: { externalId: key, name: `Player ${key}` },
        metric: 'minutes',
        value: 90,
      }));
    const people = (keys: string[]) => keys.map((key) => squads.ids[key]);
    const statsBySide = async (m: { home: string; away: string }) => {
      const { rows } = await client.query<{ participant_id: string; person_id: string }>(
        `SELECT participant_id, person_id FROM fixture_player_stat
          WHERE participant_id = ANY($1::uuid[])`,
        [[m.home, m.away]],
      );
      const of = (participant: string) =>
        rows
          .filter((r) => r.participant_id === participant)
          .map((r) => r.person_id)
          .sort();
      return { home: of(m.home), away: of(m.away) };
    };

    it('applies a club’s rule to its own players when the feed filed the line-ups and statistics the wrong way round (T-2192)', async () => {
      const m = await match(PL_2024);
      await rule({ kind: 'person', participant: m.home, externalId: '500', person: id.r });
      const homeClub = [...squads.home.map((key, n) => player(key, n + 1)), player('500', 68)];
      const awayClub = squads.away.map((key, n) => player(key, n + 1));
      // The answer files the home club's players under the away side and the
      // away club's under the home side.
      await store.saveLineup('api_football', m.fixture, answer(awayClub, homeClub));
      const persons = async (participant: string) =>
        (await lineup(participant)).map(([person]) => person).sort();
      expect(await persons(m.home)).toEqual([...people(squads.home), id.r].sort());
      expect(await persons(m.away)).toEqual(people(squads.away).sort());
      // The rule is recorded on the side it was applied on, the home club's.
      const { rows: applied } = await client.query(
        `SELECT o.participant_id FROM lineup_override_applied o
           JOIN lineup_override r ON r.id = o.override_id
          WHERE r.participant_id = $1`,
        [m.home],
      );
      expect(applied).toEqual([{ participant_id: m.home }]);
      // The same answer again changes nothing.
      const again = await store.saveLineup('api_football', m.fixture, answer(awayClub, homeClub));
      expect(again.changed).toBe(0);

      const reversed = [
        ...minutes('home', squads.away),
        ...minutes('away', [...squads.home, '500']),
      ];
      await store.savePlayerStatistics('api_football', m.fixture, reversed);
      expect(await statsBySide(m)).toEqual({
        home: [...people(squads.home), id.r].sort(),
        away: people(squads.away).sort(),
      });
      // The same answer again, as every poll sends it: nothing written, and
      // no minute on the other side or for W (rev-2026-12-20-12).
      const statsAgain = await store.savePlayerStatistics('api_football', m.fixture, reversed);
      expect(statsAgain.changed).toBe(0);
      expect(await statsBySide(m)).toEqual({
        home: [...people(squads.home), id.r].sort(),
        away: people(squads.away).sort(),
      });
    });

    it('writes a repeated wrong-way-round statistics answer on its sides without a rule, once (T-1628, rev-2026-12-20-13)', async () => {
      const m = await match(PL_2024);
      const homeClub = squads.home.map((key, n) => player(key, n + 1));
      const awayClub = squads.away.map((key, n) => player(key, n + 1));
      await store.saveLineup('api_football', m.fixture, answer(homeClub, awayClub));
      const reversed = [...minutes('home', squads.away), ...minutes('away', squads.home)];
      for (let ask = 0; ask < 3; ask += 1) {
        const write = await store.savePlayerStatistics('api_football', m.fixture, reversed);
        if (ask > 0) expect(write.changed).toBe(0);
        expect(await statsBySide(m)).toEqual({
          home: people(squads.home).sort(),
          away: people(squads.away).sort(),
        });
      }
      // An answer filed the right way round is written as it is.
      const right = [...minutes('home', squads.home), ...minutes('away', squads.away)];
      expect((await store.savePlayerStatistics('api_football', m.fixture, right)).changed).toBe(0);
    });

    it('lets the match’s minutes turn a wrong-way-round line-up of players with no history, then keeps both (D-294, rev-2026-12-20-14)', async () => {
      const m = await match(PL_2024);
      const homeClub = unknowns.home.map((key, n) => player(key, n + 1));
      const awayClub = unknowns.away.map((key, n) => player(key, n + 1));
      // The line-up filed the wrong way round: nothing on record can tell yet.
      await store.saveLineup('api_football', m.fixture, answer(awayClub, homeClub));
      const persons = async (participant: string) =>
        (await lineup(participant)).map(([person]) => person).sort();
      expect(await persons(m.home)).toEqual(people(unknowns.away).sort());
      // The statistics filed the right way round: their minutes turn the line-up.
      const right = [...minutes('home', unknowns.home), ...minutes('away', unknowns.away)];
      for (let ask = 0; ask < 2; ask += 1) {
        const write = await store.savePlayerStatistics('api_football', m.fixture, right);
        if (ask > 0) expect(write.changed).toBe(0);
        expect(await persons(m.home)).toEqual(people(unknowns.home).sort());
        expect(await persons(m.away)).toEqual(people(unknowns.away).sort());
        expect(await statsBySide(m)).toEqual({
          home: people(unknowns.home).sort(),
          away: people(unknowns.away).sort(),
        });
      }
    });

    it('keeps a VAR review whose person a drop rule removes, with no person (T-2192)', async () => {
      const m = await match(PL_2024);
      await rule({ kind: 'drop', participant: m.home, externalId: '500' });
      const write = await store.saveIncidents('api_football', m.fixture, [
        oneIncident(1, 'home', 'var', '500'),
        oneIncident(2, 'home', 'goal', '500'),
      ]);
      // The goal is not written without its scorer and is named; the review
      // stands on its own, with no person rather than the dropped id's.
      expect(write.unresolved).toEqual(['person:500']);
      expect(await incidentPeople(m.fixture)).toEqual([[1, null]]);
      const { rows } = await client.query<{ kind: string; detail: string; participant_id: string }>(
        `SELECT kind, detail, participant_id FROM incident WHERE fixture_id = $1`,
        [m.fixture],
      );
      expect(rows).toEqual([{ kind: 'var', detail: 'goal_cancelled', participant_id: m.home }]);
    });

    it('keeps a match rule with its club when the match is turned round (D-531)', async () => {
      const m = await match(PL_2024);
      await rule({ kind: 'person', participant: m.home, externalId: '500', person: id.r });
      await client.query('SAVEPOINT turn');
      await client.query(
        `ALTER TABLE fixture_participant DROP CONSTRAINT fixture_participant_one_per_side`,
      );
      await client.query(
        `UPDATE fixture_participant SET side = CASE side WHEN 'home' THEN 'away' ELSE 'home' END
          WHERE fixture_id = $1`,
        [m.fixture],
      );
      await client.query(
        `ALTER TABLE fixture_participant
           ADD CONSTRAINT fixture_participant_one_per_side UNIQUE (fixture_id, side)`,
      );
      // The ruled club is the away side now.
      await store.saveLineup(
        'api_football',
        m.fixture,
        answer([player('500', 1)], [player('500', 68)]),
      );
      expect(await lineup(m.home)).toEqual([[id.r, 68]]);
      expect(await lineup(m.away)).toEqual([[id.w, 1]]);
      await client.query('RELEASE SAVEPOINT turn');
      // Its `ALTER TABLE` waits for whoever writes match sides beside it, the two worlds' spec for one.
    }, 60_000);

    it('never rewrites or deletes a rule; it is released once', async () => {
      const m = await match(PL_2024);
      const kept = await rule({ kind: 'drop', participant: m.home, externalId: '9' });
      const refused = async (sql: string, values: unknown[]) => {
        await client.query('SAVEPOINT refusal');
        try {
          await client.query(sql, values);
          return 'allowed';
        } catch (error) {
          return (error as Error).message;
        } finally {
          await client.query('ROLLBACK TO SAVEPOINT refusal');
        }
      };
      expect(
        await refused(`UPDATE lineup_override SET reason = 'other' WHERE id = $1`, [kept]),
      ).toMatch(/never rewritten/);
      expect(await refused(`DELETE FROM lineup_override WHERE id = $1`, [kept])).toMatch(
        /never deleted/,
      );
      expect(
        await refused(`UPDATE lineup_override SET released_at = now() WHERE id = $1`, [kept]),
      ).toMatch(/lineup_override_release_whole/);
      await release(kept);
      expect(
        await refused(`UPDATE lineup_override SET release_reason = 'again' WHERE id = $1`, [kept]),
      ).toMatch(/never rewritten/);
      // Two active rules for one id on one side are one too many.
      await rule({ kind: 'drop', participant: m.home, externalId: '9' });
      expect(
        await refused(
          `INSERT INTO lineup_override (provider, kind, participant_id, external_id, reason, created_by)
           VALUES ('api_football', 'drop', $1, '9', 'again', $2)`,
          [m.home, id.editor],
        ),
      ).toMatch(/lineup_override_match_id_active/);
      // An add is a match rule only.
      expect(
        await refused(
          `INSERT INTO lineup_override (provider, kind, team_id, season_id, person_id, role, reason, created_by)
           VALUES ('api_football', 'add', $1, $2, $3, 'bench', 'club add', $4)`,
          [id.home, PL_2024, id.a, id.editor],
        ),
      ).toMatch(/lineup_override_one_scope/);
      // A match goes with its rules (the cascade), as production never does.
      expect(await refused(`DELETE FROM fixture WHERE id = $1`, [m.fixture])).toBe('allowed');
    });
  },
);
