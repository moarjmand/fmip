import { randomUUID } from 'node:crypto';
import type { NormalisedFixture } from '@fmip/ingestion';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IngestStore, type PollTarget, type RefResolver } from './ingest-store';

/**
 * T-2188 (D-532): a match's status and kick-off an administrator set by hand
 * (`status_source` / `kickoff_source = 'editor'`, written by `catalog.mjs
 * --set-status` / `--set-kickoff`, whose own spec is
 * `packages/db/src/catalog-editor.spec.ts`) survive every answer of the feed
 * until they are released; an editor's status holds the minute and the
 * scores with it. And a season renamed by hand (`--set-season-label`) is
 * still found by the label the providers give it (`provider_label`).
 */
const DATABASE_URL = process.env.DATABASE_URL;

const UNITED = '00000000-0000-4000-8000-000000000601';
const LIVERPOOL = '00000000-0000-4000-8000-000000000602';

const KNOWN: Record<string, string> = {
  'team:united': UNITED,
  'team:liverpool': LIVERPOOL,
};

const RESOLVER: RefResolver = {
  resolve: (ref) => {
    const internalId = KNOWN[`${ref.entityType}:${ref.externalId}`];
    return Promise.resolve(
      internalId === undefined ? { kind: 'queued' } : { kind: 'resolved', internalId },
    );
  },
  link: () => Promise.resolve({ kind: 'linked' }),
};

type Answer = Partial<Pick<NormalisedFixture, 'kickoffAt' | 'status' | 'minute' | 'scores'>>;

function match(externalId: string, answer: Answer = {}): NormalisedFixture {
  return {
    externalId,
    competition: { externalId: 't2188-league', name: 'T-2188 League' },
    season: { label: '2026/27', startYear: 2026 },
    stage: null,
    round: null,
    kickoffAt: '2026-12-20T17:00:00Z',
    status: 'scheduled',
    minute: null,
    home: { externalId: 'liverpool', name: 'liverpool' },
    away: { externalId: 'united', name: 'united' },
    venue: null,
    referee: null,
    scores: {
      current: null,
      halfTime: null,
      fullTime: null,
      extraTime: null,
      penalties: null,
      aggregate: null,
    },
    ...answer,
  } as unknown as NormalisedFixture;
}

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  "an editor's status and kick-off through the polls (T-2188)",
  () => {
    let pool: Pool;
    let store: IngestStore;
    const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-6);
    const competition = randomUUID();
    const season = randomUUID();
    const written: string[] = [];
    // The season shown as "2026" whose providers call it "2026/27".
    const target: PollTarget = {
      competitionId: competition,
      competitionExternalId: 't2188-league',
      seasonId: season,
      seasonLabel: '2026',
      seasonStart: '2026-02-20',
      seasonEnd: '2026-12-06',
    };

    type State = {
      status: string;
      status_source: string;
      minute: number | null;
      kickoff_at: string;
      kickoff_source: string;
      scores: string;
    };
    async function stateOf(fixtureId: string): Promise<State | undefined> {
      const { rows } = await pool.query<State>(
        `SELECT f.status, f.status_source, f.minute,
                to_char(f.kickoff_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"') AS kickoff_at,
                f.kickoff_source,
                (SELECT count(*) FROM fixture_score s WHERE s.fixture_id = f.id)::text AS scores
           FROM fixture f WHERE f.id = $1`,
        [fixtureId],
      );
      return rows[0];
    }

    const poll = (externalId: string, answer: Answer = {}) =>
      store.saveFixture('api_football', target, match(externalId, answer), 'fixtures');

    async function created(externalId: string): Promise<string> {
      const first = await poll(externalId);
      const fixtureId = first.fixtureId;
      if (fixtureId === undefined)
        throw new Error(`the match was not written: ${first.unresolved}`);
      written.push(fixtureId);
      await pool.query(
        `INSERT INTO provider_mapping (provider, entity_type, external_id, internal_id)
         VALUES ('api_football', 'fixture', $1, $2)`,
        [externalId, fixtureId],
      );
      return fixtureId;
    }

    beforeAll(async () => {
      pool = new Pool({ connectionString: DATABASE_URL });
      store = new IngestStore(pool, RESOLVER);
      await pool.query(
        `INSERT INTO competition (id, name, kind, scope, gender)
         VALUES ($1, 'T-2188 League', 'league', 'continental', 'men')`,
        [competition],
      );
      // What `catalog.mjs --set-season-label --label 2026` leaves.
      await pool.query(
        `INSERT INTO season (id, competition_id, label, provider_label, start_date, end_date, is_current)
         VALUES ($1, $2, '2026', '2026/27', '2026-02-20', '2026-12-06', false)`,
        [season, competition],
      );
    });

    afterAll(async () => {
      if (pool === undefined) return;
      await pool.query(
        `DELETE FROM provider_mapping WHERE entity_type = 'fixture' AND internal_id = ANY($1::uuid[])`,
        [written],
      );
      await pool.query(`DELETE FROM fixture_score WHERE fixture_id = ANY($1::uuid[])`, [written]);
      await pool.query(`DELETE FROM fixture_participant WHERE fixture_id = ANY($1::uuid[])`, [
        written,
      ]);
      await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [written]);
      await pool.query(`DELETE FROM season WHERE id = $1`, [season]);
      await pool.query(`DELETE FROM competition WHERE id = $1`, [competition]);
      await pool.end();
    });

    it('finds a renamed season by the providers’ label', async () => {
      expect(await store.seasonId(target, '2026/27')).toBe(season);
      expect(await store.seasonId(target, '2026')).toBe(season);
      expect(await store.seasonId(target, '2025/26')).toBeNull();
      const fixtureId = await created(`t2188-season-${RUN}`);
      const { rows } = await pool.query<{ season_id: string }>(
        `SELECT season_id FROM fixture WHERE id = $1`,
        [fixtureId],
      );
      expect(rows[0]?.season_id).toBe(season);
    });

    it('keeps an editor’s status, minute and scores, and its kick-off, until released', async () => {
      const externalId = `t2188-editor-${RUN}`;
      const fixtureId = await created(externalId);
      // What `--set-status postponed` and `--set-kickoff` write, with their audit rows.
      await pool.query(
        `UPDATE fixture SET status = 'postponed', status_source = 'editor', minute = NULL,
                            kickoff_at = '2026-12-27T15:00Z', kickoff_source = 'editor'
          WHERE id = $1`,
        [fixtureId],
      );
      const editors: State = {
        status: 'postponed',
        status_source: 'editor',
        minute: null,
        kickoff_at: '2026-12-27T15:00Z',
        kickoff_source: 'editor',
        scores: '0',
      };

      // The feed's old answer: nothing written.
      expect((await poll(externalId)).changed).toBe(0);
      expect(await stateOf(fixtureId)).toEqual(editors);
      // A live answer with a minute and a score, another kick-off: all held.
      const live: Answer = {
        status: 'live',
        minute: 30,
        kickoffAt: '2026-12-20T18:00:00Z',
        scores: {
          current: { home: 1, away: 0 },
          halfTime: null,
          fullTime: null,
          extraTime: null,
          penalties: null,
          aggregate: null,
        } as unknown as NormalisedFixture['scores'],
      };
      await store.saveFixture('api_football', target, match(externalId, live), 'live');
      expect(await stateOf(fixtureId)).toEqual(editors);

      // The kick-off released: the next answer moves it, the status still held.
      await pool.query(`UPDATE fixture SET kickoff_source = 'provider' WHERE id = $1`, [fixtureId]);
      expect(
        (await poll(externalId, { kickoffAt: '2027-01-03T15:00:00Z' })).changed,
      ).toBeGreaterThan(0);
      expect(await stateOf(fixtureId)).toEqual({
        ...editors,
        kickoff_at: '2027-01-03T15:00Z',
        kickoff_source: 'provider',
      });

      // The status released: the feed's answer decides it again.
      await pool.query(`UPDATE fixture SET status_source = 'provider' WHERE id = $1`, [fixtureId]);
      expect(
        (await poll(externalId, { kickoffAt: '2027-01-03T15:00:00Z', status: 'cancelled' }))
          .changed,
      ).toBeGreaterThan(0);
      expect(await stateOf(fixtureId)).toMatchObject({
        status: 'cancelled',
        status_source: 'provider',
      });
    });
  },
);
