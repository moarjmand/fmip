import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PostgresCompetitionStore } from './internal/competition-store';
import { PostgresTeamStore } from './internal/team-store';

/**
 * T-2012 (aud-2026-12-02-04, D-482) against the real schema: a postponed
 * fixture whose meeting the same season holds under another fixture (same
 * round, same home club, same away club; scheduled, live, finished or
 * awarded) is a shell, `fixture_is_postponed_shell()`, and the competition's
 * and the team's fixture lists leave it out. Nothing is deleted. A postponed
 * second leg of a two-legged tie (same round, sides swapped; `leg` is never
 * stored) is a match of its own (rev-2026-12-03-01), and so are a postponed
 * fixture with no twin, one whose twin is in another round, and one with no
 * round: all stay listed.
 */
const DATABASE_URL = process.env.DATABASE_URL;

const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const LEAGUE = randomUUID();
const SEASON = randomUUID();
const TEAMS = [randomUUID(), randomUUID(), randomUUID(), randomUUID()] as const;

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'a postponed shell beside its replay',
  () => {
    let pool: Pool;
    const ids: Record<string, string> = {};

    async function fixture(
      key: string,
      status: string,
      round: string | null,
      kickoff: string,
      home: string,
      away: string,
    ): Promise<void> {
      const id = randomUUID();
      ids[key] = id;
      await pool.query(
        `INSERT INTO fixture (id, season_id, round, kickoff_at, status)
         VALUES ($1, $2, $3, $4::timestamptz, $5)`,
        [id, SEASON, round, kickoff, status],
      );
      await pool.query(
        `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
        [id, home, away],
      );
    }

    async function shell(key: string): Promise<boolean> {
      const { rows } = await pool.query<{ shell: boolean }>(
        `SELECT fixture_is_postponed_shell($1) AS shell`,
        [ids[key]],
      );
      return rows[0]?.shell ?? false;
    }

    beforeAll(async () => {
      pool = new Pool({ connectionString: DATABASE_URL });
      await pool.query(
        `INSERT INTO competition (id, name, kind, scope, gender)
         VALUES ($1, $2, 'league', 'continental', 'men')`,
        [LEAGUE, `Test Shell League ${RUN}`],
      );
      await pool.query(
        `INSERT INTO season (id, competition_id, label, start_date, end_date, is_current)
         VALUES ($1, $2, '2088/89', DATE '2088-07-01', DATE '2089-06-01', true)`,
        [SEASON, LEAGUE],
      );
      await pool.query(
        `INSERT INTO team (id, name, kind, gender) VALUES
           ($1, $5, 'club', 'men'), ($2, $6, 'club', 'men'),
           ($3, $7, 'club', 'men'), ($4, $8, 'club', 'men')`,
        [...TEAMS, ...TEAMS.map((_, i) => `Test Shell Club ${i} ${RUN}`)],
      );
      const [a, b, c, d] = TEAMS;
      // Rangers v Aberdeen: postponed in round 12, then played in round 12 under a new id.
      await fixture('shell', 'postponed', 'Regular Season - 12', '2088-10-31T15:00:00Z', a, b);
      await fixture('replay', 'finished', 'Regular Season - 12', '2088-11-24T19:45:00Z', a, b);
      // A two-legged tie: the first leg played, the second (sides swapped, same round) postponed.
      await fixture('firstLeg', 'finished', 'Round of 16', '2088-11-07T19:00:00Z', d, c);
      await fixture('secondLeg', 'postponed', 'Round of 16', '2088-11-14T19:00:00Z', c, d);
      // Postponed with no new date: no twin at all.
      await fixture('alone', 'postponed', 'Regular Season - 14', '2088-11-14T15:00:00Z', a, c);
      // The same clubs meet again in another round: not this meeting.
      await fixture('otherRound', 'postponed', 'Regular Season - 15', '2088-11-21T15:00:00Z', b, d);
      await fixture(
        'laterMeeting',
        'finished',
        'Regular Season - 30',
        '2089-03-21T15:00:00Z',
        b,
        d,
      );
      // No round: nothing says the two are one meeting.
      await fixture('noRound', 'postponed', null, '2088-11-28T15:00:00Z', c, a);
      await fixture('noRoundTwin', 'finished', null, '2088-12-28T15:00:00Z', c, a);
    });

    afterAll(async () => {
      if (pool === undefined) return;
      await pool.query(`DELETE FROM fixture WHERE season_id = $1`, [SEASON]);
      await pool.query(`DELETE FROM season WHERE id = $1`, [SEASON]);
      await pool.query(`DELETE FROM competition WHERE id = $1`, [LEAGUE]);
      await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [[...TEAMS]]);
      await pool.end();
    });

    it('calls a postponed fixture a shell only when its meeting is held under another', async () => {
      expect(await shell('shell')).toBe(true);
      expect(await shell('replay')).toBe(false);
      expect(await shell('secondLeg')).toBe(false);
      expect(await shell('firstLeg')).toBe(false);
      expect(await shell('alone')).toBe(false);
      expect(await shell('otherRound')).toBe(false);
      expect(await shell('noRound')).toBe(false);
    });

    it('leaves the shell out of the competition’s and the team’s fixtures, and deletes nothing', async () => {
      const listed = (await new PostgresCompetitionStore(pool).fixtures(SEASON)).fixtures.map(
        (f) => f.id,
      );
      expect(listed).not.toContain(ids.shell);
      for (const key of ['replay', 'firstLeg', 'secondLeg', 'alone', 'otherRound', 'noRound']) {
        expect(listed).toContain(ids[key]);
      }

      const team = (await new PostgresTeamStore(pool).fixtures(TEAMS[0], [SEASON])).fixtures.map(
        (f) => f.id,
      );
      expect(team).toEqual([ids.alone, ids.replay, ids.noRound, ids.noRoundTwin]);

      const { rows } = await pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM fixture WHERE season_id = $1`,
        [SEASON],
      );
      expect(rows[0]?.n).toBe(9);
    });
  },
);
