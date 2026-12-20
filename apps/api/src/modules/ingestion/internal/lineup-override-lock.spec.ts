import { randomUUID } from 'node:crypto';
import type { NormalisedIncident, NormalisedPlayerStat, Side } from '@fmip/ingestion';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error -- a plain script of packages/db, deliberately not part of the TypeScript build.
import * as lineupFix from '../../../../../../packages/db/scripts/lineup-fix.mjs';
import { IngestStore, type RefResolver } from './ingest-store';

const fixLineup = lineupFix.fixLineup as (
  client: unknown,
  options: Record<string, unknown>,
  say?: (line: string) => void,
) => Promise<Record<string, unknown> & { refused?: string }>;

/**
 * The line-up lock (T-2189, D-533, rev-2026-12-20-08): an editor's correction
 * and an ingestion write of the same match never interleave. Here a second
 * connection plays `lineup-fix.mjs`: it holds the fixture's `lineup_write`
 * lock, writes a rule and commits; statistics and incidents asked for
 * meanwhile wait for it, then read the rule and write the right person.
 * Real commits, so the rows are cleaned up by deleting the match (its rules
 * go with it) and then the rest.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const PL_2025 = '00000000-0000-4000-8000-000000000302';
const ENGLAND = '00000000-0000-4000-8000-000000000101';

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'the line-up lock between a correction and ingestion (T-2189)',
  () => {
    let pool: Pool;
    const RUN = randomUUID().slice(0, 8);
    const id = {
      editor: '',
      home: randomUUID(),
      away: randomUUID(),
      w: randomUUID(),
      r: randomUUID(),
    };
    const fixtures: string[] = [];

    const resolver: RefResolver = {
      resolve: (ref) =>
        Promise.resolve(
          ref.externalId === '500' ? { kind: 'resolved', internalId: id.w } : { kind: 'queued' },
        ),
      link: () => Promise.resolve({ kind: 'linked' }),
    };

    async function match(): Promise<{ fixture: string; home: string }> {
      const fixture = randomUUID();
      fixtures.push(fixture);
      await pool.query(
        `INSERT INTO fixture (id, season_id, kickoff_at, status)
         VALUES ($1, $2, timestamptz '2025-09-20T14:00:00Z', 'finished')`,
        [fixture, PL_2025],
      );
      const { rows } = await pool.query<{ id: string; side: Side }>(
        `INSERT INTO fixture_participant (fixture_id, team_id, side)
         VALUES ($1, $2, 'home'), ($1, $3, 'away') RETURNING id, side`,
        [fixture, id.home, id.away],
      );
      return { fixture, home: rows.find((r) => r.side === 'home')?.id ?? '' };
    }

    /** The command's transaction: lock, rule, then `release()` commits it. */
    async function correctionHeld(fixture: string, participant: string) {
      const client = await pool.connect();
      await client.query('BEGIN');
      await client.query(
        `SELECT pg_advisory_xact_lock(hashtext('lineup_write'), hashtext($1::text))`,
        [fixture],
      );
      await client.query(
        `INSERT INTO lineup_override
           (provider, kind, participant_id, external_id, person_id, reason, created_by)
         VALUES ('api_football', 'person', $1, '500', $2, 'T-2189 lock test', $3)`,
        [participant, id.r, id.editor],
      );
      return async () => {
        await client.query('COMMIT');
        client.release();
      };
    }

    /** Whether the promise is still waiting after a moment. */
    async function stillWaiting(work: Promise<unknown>): Promise<boolean> {
      const pending = Symbol('pending');
      const first = await Promise.race([
        work.then(() => 'done'),
        new Promise((resolve) => setTimeout(() => resolve(pending), 300)),
      ]);
      return first === pending;
    }

    beforeAll(async () => {
      pool = new Pool({ connectionString: DATABASE_URL, max: 4 });
      const { rows } = await pool.query<{ id: string }>(
        `INSERT INTO user_account
           (username, display_name, email, country_id, preferred_language, timezone,
            accepted_rules_at, email_verified_at)
         VALUES ($1, 'T-2189 Lock', $2, $3, 'en', 'UTC', now(), now()) RETURNING id`,
        [`lk${RUN}`, `lk${RUN}@example.test`, ENGLAND],
      );
      id.editor = rows[0]?.id ?? '';
      await pool.query(
        `INSERT INTO user_account
           (username, display_name, email, country_id, preferred_language, timezone,
            accepted_rules_at, email_verified_at, status)
         VALUES ($1, 'T-2189 Admin', $2, $3, 'en', 'UTC', now(), now(), 'active')`,
        [`la${RUN}`, `la${RUN}@example.test`, ENGLAND],
      );
      admin = `la${RUN}@example.test`;
      await pool.query(
        `INSERT INTO user_role (user_id, role, reason)
         SELECT id, 'admin', 'T-2189 lock test' FROM user_account WHERE email = $1`,
        [admin],
      );
      await pool.query(
        `INSERT INTO team (id, country_id, name, kind, gender)
         VALUES ($1, $3, $4, 'club', 'men'), ($2, $3, $5, 'club', 'men')`,
        [id.home, id.away, ENGLAND, `T-2189 lock home ${RUN}`, `T-2189 lock away ${RUN}`],
      );
      await pool.query(`INSERT INTO person (id, full_name) VALUES ($1, $3), ($2, $4)`, [
        id.w,
        id.r,
        `T-2189 W ${RUN}`,
        `T-2189 R ${RUN}`,
      ]);
    });

    /**
     * An administrator for the command's own runs. Their audit rows are
     * immutable, so this account and its audit rows stay behind in the test
     * database; everything else is removed.
     */
    let admin = '';

    afterAll(async () => {
      if (pool === undefined) return;
      await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [fixtures]);
      await pool.query(`DELETE FROM person WHERE id = ANY($1::uuid[])`, [[id.w, id.r]]);
      await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [[id.home, id.away]]);
      await pool.query(`DELETE FROM user_account WHERE id = $1`, [id.editor]);
      await pool.end();
    });

    it('a stat asked during a correction waits for it and writes the rule’s person', async () => {
      const m = await match();
      const store = new IngestStore(pool, resolver);
      const commit = await correctionHeld(m.fixture, m.home);
      const stat: NormalisedPlayerStat = {
        side: 'home',
        player: { externalId: '500', name: 'Player 500' },
        metric: 'minutes',
        value: 90,
      };
      const write = store.savePlayerStatistics('api_football', m.fixture, [stat]);
      expect(await stillWaiting(write)).toBe(true);
      await commit();
      await write;
      const { rows } = await pool.query<{ person_id: string }>(
        `SELECT person_id FROM fixture_player_stat WHERE participant_id = $1`,
        [m.home],
      );
      expect(rows).toEqual([{ person_id: id.r }]);
    });

    it('holds one connection a write: the resolver runs before the transaction (rev-2026-12-20-10)', async () => {
      const m = await match();
      // A pool of one, and a resolver that needs a connection of it, as the
      // real one does: resolving inside the transaction would wait forever.
      const single = new Pool({ connectionString: DATABASE_URL, max: 1 });
      try {
        const needy: RefResolver = {
          resolve: async (ref) => {
            await single.query('SELECT 1');
            return resolver.resolve(ref, null);
          },
          link: resolver.link,
        };
        const store = new IngestStore(single, needy);
        const write = store.saveLineup('api_football', m.fixture, {
          fixtureExternalId: 'x',
          home: {
            formation: null,
            coach: null,
            kitColour: null,
            players: [
              {
                externalId: '500',
                name: 'Player 500',
                role: 'starter',
                shirtNumber: 1,
                position: null,
                isCaptain: false,
                grid: null,
              },
            ],
          },
          away: { formation: null, coach: null, kitColour: null, players: [] },
        });
        const done = await Promise.race([
          write.then(() => true),
          new Promise((resolve) => setTimeout(() => resolve(false), 5000)),
        ]);
        expect(done).toBe(true);
      } finally {
        await single.end();
      }
      const { rows } = await pool.query<{ person_id: string }>(
        `SELECT person_id FROM lineup WHERE participant_id = $1`,
        [m.home],
      );
      expect(rows).toEqual([{ person_id: id.w }]);
    });

    it('an incident asked during a correction waits for it and names the rule’s person', async () => {
      const m = await match();
      const store = new IngestStore(pool, resolver);
      const commit = await correctionHeld(m.fixture, m.home);
      const goal: NormalisedIncident = {
        fixtureExternalId: 'x',
        sequence: 1,
        minute: 12,
        addedTime: null,
        kind: 'goal',
        side: 'home',
        player: { externalId: '500', name: 'Player 500' },
        relatedPlayer: null,
        detail: null,
        inShootout: false,
      };
      const write = store.saveIncidents('api_football', m.fixture, [goal]);
      expect(await stillWaiting(write)).toBe(true);
      await commit();
      await write;
      const { rows } = await pool.query<{ person_id: string }>(
        `SELECT person_id FROM incident WHERE fixture_id = $1`,
        [m.fixture],
      );
      expect(rows).toEqual([{ person_id: id.r }]);
    });

    /** A correction committed by the command, as an administrator runs it. */
    async function corrected(m: { fixture: string }): Promise<string> {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fixLineup(
          client,
          {
            verb: 'correct',
            provider: 'api_football',
            fixture: m.fixture,
            season: null,
            team: id.home,
            externalId: '500',
            to: id.r,
            // No provider mapping here: the rows are found by person.
            fromPerson: id.w,
            by: admin,
            reason: 'T-2189 lock test',
            dryRun: false,
          },
          () => undefined,
        );
        await client.query('COMMIT');
        return String(result.rule);
      } finally {
        client.release();
      }
    }

    /** `--release` in its own transaction, left open until `commit()`. */
    async function releasing(rule: string) {
      const client = await pool.connect();
      await client.query('BEGIN');
      const work = fixLineup(
        client,
        { verb: 'release', override: rule, by: admin, reason: 'T-2189 lock test', dryRun: false },
        () => undefined,
      );
      return {
        work,
        commit: async () => {
          const result = await work;
          await client.query('COMMIT');
          client.release();
          return result;
        },
      };
    }

    const minutes = async (participant: string) =>
      (
        await pool.query<{ person_id: string }>(
          `SELECT person_id FROM fixture_player_stat WHERE participant_id = $1 ORDER BY person_id`,
          [participant],
        )
      ).rows.map((r) => r.person_id);

    const stat = (value: number): NormalisedPlayerStat => ({
      side: 'home',
      player: { externalId: '500', name: 'Player 500' },
      metric: 'minutes',
      value,
    });

    it('a release waits for an ingestion write under way, then hands back what it wrote (rev-2026-12-20-09)', async () => {
      const m = await match();
      // W's minutes, which the correction moves to R and records.
      await pool.query(
        `INSERT INTO fixture_player_stat (participant_id, person_id, metric, value)
         VALUES ($1, $2, 'minutes', 90)`,
        [m.home, id.w],
      );
      const rule = await corrected(m);
      // Ingestion mid-write: the match's lock held, R's shots written by the
      // rule, not yet committed.
      const ingestion = await pool.connect();
      await ingestion.query('BEGIN');
      await ingestion.query(
        `SELECT pg_advisory_xact_lock(hashtext('lineup_write'), hashtext($1::text))`,
        [m.fixture],
      );
      await ingestion.query(
        `INSERT INTO fixture_player_stat (participant_id, person_id, metric, value)
         VALUES ($1, $2, 'shots', 2)`,
        [m.home, id.r],
      );
      const release = await releasing(rule);
      expect(await stillWaiting(release.work)).toBe(true);
      // The release waits on the match's lock and holds nothing of the rule
      // yet, so the side's first application (its foreign key check takes
      // KEY SHARE on the rule) goes through: no deadlock.
      const applying = ingestion.query(
        `INSERT INTO lineup_override_applied (override_id, participant_id) VALUES ($1, $2)`,
        [rule, m.home],
      );
      expect(await stillWaiting(applying)).toBe(false);
      await applying;
      await ingestion.query('COMMIT');
      ingestion.release();
      const result = await release.commit();
      expect(result.refused).toBeUndefined();
      // No deadlock: the recorded minutes and the shots the side's write
      // added are both W's again.
      expect(await minutes(m.home)).toEqual([id.w, id.w]);
    });

    it('an ingestion write during a release waits for it and writes with the rule gone', async () => {
      const m = await match();
      const rule = await corrected(m);
      const release = await releasing(rule);
      await release.work;
      const store = new IngestStore(pool, resolver);
      const write = store.savePlayerStatistics('api_football', m.fixture, [stat(88)]);
      expect(await stillWaiting(write)).toBe(true);
      await release.commit();
      await write;
      expect(await minutes(m.home)).toEqual([id.w]);
    });
  },
);
