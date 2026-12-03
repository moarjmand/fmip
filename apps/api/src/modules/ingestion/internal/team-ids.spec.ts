import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CoachStore } from './coach-store';
import { IngestStore, type MediaSink, type RefResolver } from './ingest-store';
import { TeamSeasonStore } from './team-season-store';
import { TransferStore } from './transfer-store';

/**
 * A club holding two ids of one provider (T-2013, D-483, rev-2026-12-03-04),
 * as a team merge leaves it (Al Shorta: 5242, its own, and 28571, merged in).
 * The club jobs ask by its first mapping, never the lowest id as text; the
 * transfers job by every id; and an empty answer under one id never removes
 * the squad or the season statistics the other gave.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const PROVIDER = 'api_football';
const RUN = randomUUID().slice(0, 8);
const LATER = '2100-01-01T00:00:00.000Z';

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'a club with two provider ids (T-2013)',
  () => {
    let pool: Pool;
    const club = randomUUID();
    const opponent = randomUUID();
    const competition = randomUUID();
    const season = randomUUID();
    const fixture = randomUUID();
    const person = randomUUID();
    // The club's own id sorts after the merged-in one as text, as 5242 does after 28571.
    const own = `zz-${RUN}-5242`;
    const merged = `aa-${RUN}-28571`;
    const resolver = {
      resolve: () => Promise.resolve({ kind: 'unresolved' }),
      link: () => Promise.reject(new Error('not used')),
    } as unknown as RefResolver;
    const media: MediaSink = { note: async () => undefined, noteIfEmpty: async () => undefined };

    beforeAll(async () => {
      pool = new Pool({ connectionString: DATABASE_URL });
      await pool.query(
        `INSERT INTO team (id, name, kind, gender) VALUES
           ($1, $3, 'club', 'men'), ($2, $4, 'club', 'men')`,
        [club, opponent, `T-2013 Club ${RUN}`, `T-2013 Opponent ${RUN}`],
      );
      await pool.query(
        `INSERT INTO competition (id, name, kind, scope, gender)
         VALUES ($1, $2, 'cup', 'continental', 'men')`,
        [competition, `T-2013 Cup ${RUN}`],
      );
      await pool.query(
        `INSERT INTO season (id, competition_id, label, start_date, end_date, is_current)
         VALUES ($1, $2, '2026/27', '2026-08-01', '2027-05-31', true)`,
        [season, competition],
      );
      await pool.query(
        `INSERT INTO fixture (id, season_id, kickoff_at, status)
         VALUES ($1, $2, now() - interval '3 days', 'finished')`,
        [fixture, season],
      );
      await pool.query(
        `INSERT INTO fixture_participant (fixture_id, team_id, side)
         VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
        [fixture, club, opponent],
      );
      await pool.query(`INSERT INTO person (id, full_name) VALUES ($1, 'T-2013 Player')`, [person]);
      await pool.query(
        `INSERT INTO provider_mapping (provider, entity_type, external_id, internal_id, first_seen_at, last_seen_at)
         VALUES ($1, 'team', $2, $4, '2020-01-01', now()),
                ($1, 'team', $3, $4, now(), now()),
                ($1, 'team', $5, $6, now(), now()),
                ($1, 'competition', $7, $8, now(), now())`,
        [
          PROVIDER,
          own,
          merged,
          club,
          `t2013-${RUN}-opp`,
          opponent,
          `t2013-${RUN}-cup`,
          competition,
        ],
      );
    });

    afterAll(async () => {
      if (pool === undefined) return;
      const client = await pool.connect();
      try {
        await client.query(`SET session_replication_role = 'replica'`);
        await client.query(`DELETE FROM provider_mapping WHERE internal_id = ANY($1::uuid[])`, [
          [club, opponent, competition],
        ]);
        for (const table of [
          'team_squad_member',
          'team_squad_fetch',
          'team_season_stat',
          'team_season_fetch',
        ]) {
          await client.query(`DELETE FROM ${table} WHERE team_id = ANY($1::uuid[])`, [
            [club, opponent],
          ]);
        }
        await client.query(`DELETE FROM fixture_participant WHERE fixture_id = $1`, [fixture]);
        await client.query(`DELETE FROM fixture WHERE id = $1`, [fixture]);
        await client.query(`DELETE FROM season WHERE id = $1`, [season]);
        await client.query(`DELETE FROM competition WHERE id = $1`, [competition]);
        await client.query(`DELETE FROM person WHERE id = $1`, [person]);
        await client.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [[club, opponent]]);
      } finally {
        await client.query(`SET session_replication_role = 'origin'`);
        client.release();
      }
      await pool.end();
    });

    it('asks squads, coaches and season statistics by the first mapping, not the lowest text', async () => {
      const squads = (
        await new IngestStore(pool, resolver).squadsDue(PROVIDER, [season], LATER, LATER, 50_000)
      ).filter((t) => t.teamId === club);
      expect(squads).toEqual([{ teamId: club, externalId: own }]);

      const coaches = (
        await new CoachStore(pool, resolver, media).teamsDue(
          PROVIDER,
          { answeredBeforeIso: LATER, retryBeforeIso: LATER },
          5,
          50_000,
        )
      ).filter((t) => t.teamId === club);
      expect(coaches.map((t) => t.externalId)).toEqual([own]);

      const seasons = (
        await new TeamSeasonStore(pool).due(
          PROVIDER,
          { settledBeforeIso: LATER, refreshBeforeIso: LATER, retryBeforeIso: LATER },
          5,
          50_000,
        )
      ).filter((a) => a.teamId === club);
      expect(seasons.map((a) => a.teamExternalId)).toEqual([own]);
    });

    it('asks a club’s transfers by every id, its own first', async () => {
      const due = (
        await new TransferStore(pool).due(
          PROVIDER,
          'team',
          { answeredBeforeIso: LATER, retryBeforeIso: LATER },
          5,
          50_000,
        )
      ).filter((a) => a.id === club);
      expect(due).toEqual([
        { subject: 'team', id: club, externalId: own, moreExternalIds: [merged] },
      ]);
    });

    it('keeps the squad on an empty listing under one of several ids; a one-id club is emptied', async () => {
      const store = new IngestStore(pool, resolver);
      await pool.query(
        `INSERT INTO team_squad_member (team_id, person_id, provider)
         VALUES ($1, $3, $4), ($2, $3, $4)`,
        [club, opponent, person, PROVIDER],
      );
      await store.replaceSquadListing(PROVIDER, club, 0, []);
      await store.replaceSquadListing(PROVIDER, opponent, 0, []);
      const { rows } = await pool.query<{ team_id: string }>(
        `SELECT team_id FROM team_squad_member WHERE team_id = ANY($1::uuid[])`,
        [[club, opponent]],
      );
      expect(rows.map((r) => r.team_id)).toEqual([club]);
      // A listing with players replaces it as before.
      await store.replaceSquadListing(PROVIDER, club, 1, [
        { personId: person, shirtNumber: 9, position: null },
      ]);
      const after = await pool.query<{ shirt_number: number }>(
        `SELECT shirt_number FROM team_squad_member WHERE team_id = $1`,
        [club],
      );
      expect(after.rows).toEqual([{ shirt_number: 9 }]);
    });

    it('keeps the season statistics when one of several ids has none', async () => {
      await pool.query(
        `INSERT INTO team_season_stat (source, team_id, season_id, played_home, biggest, formations, fetched_at)
         VALUES ($1, $2, $3, 3, '{}', '[]', now())`,
        [PROVIDER, club, season],
      );
      const store = new TeamSeasonStore(pool);
      const ask = {
        teamId: club,
        seasonId: season,
        teamExternalId: own,
        competitionExternalId: `t2013-${RUN}-cup`,
        seasonLabel: '2026/27',
      };
      await store.save(PROVIDER, ask, null, new Date().toISOString());
      const { rows } = await pool.query<{ played_home: number }>(
        `SELECT played_home FROM team_season_stat WHERE team_id = $1 AND season_id = $2`,
        [club, season],
      );
      expect(rows).toEqual([{ played_home: 3 }]);
    });
  },
);
