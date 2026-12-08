import { randomUUID } from 'node:crypto';
import type { NormalisedFixture } from '@fmip/ingestion';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IngestStore, type PollTarget, type RefResolver } from './ingest-store';

/**
 * A stage an administrator linked by hand (T-2008, D-480): `stage_source =
 * 'editor'`, written by `catalog.mjs --link-stage` (whose own spec is
 * `packages/db/src/catalog-dry-run.spec.ts`), is moved by no answer until
 * `--release-stage` hands it back. Found on Argentina's 2026/27 semi-finals,
 * which the provider names "Semi-finals" beside our stage "Clausura -
 * Semi-finals": every poll derives no stage from that round, and before this
 * the next poll after a hand-made link would have cleared it.
 */
const DATABASE_URL = process.env.DATABASE_URL;

const PREMIER_LEAGUE = '00000000-0000-4000-8000-000000000201';
const PL_2025 = '00000000-0000-4000-8000-000000000302';
const UNITED = '00000000-0000-4000-8000-000000000601';
const LIVERPOOL = '00000000-0000-4000-8000-000000000602';
const STAGE = randomUUID();
const RUN = randomUUID().slice(0, 8);
const ROUND = `T-2008 Semi-finals ${RUN}`;

const TARGET: PollTarget = {
  competitionId: PREMIER_LEAGUE,
  competitionExternalId: 't2008-league',
  seasonId: PL_2025,
  seasonLabel: '2025/26',
  seasonStart: '2025-08-15',
  seasonEnd: '2026-05-24',
};

const KNOWN: Record<string, string> = { 'team:united': UNITED, 'team:liverpool': LIVERPOOL };
const RESOLVER: RefResolver = {
  resolve: (ref) => {
    const internalId = KNOWN[`${ref.entityType}:${ref.externalId}`];
    return Promise.resolve(
      internalId === undefined ? { kind: 'queued' } : { kind: 'resolved', internalId },
    );
  },
  link: () => Promise.resolve({ kind: 'linked' }),
};

function match(externalId: string, kickoffAt = '2026-03-13T20:00:00Z'): NormalisedFixture {
  return {
    externalId,
    competition: { externalId: 'another-league', name: 'Premier League' },
    season: { label: '2025/26', startYear: 2025 },
    stage: null,
    round: ROUND,
    kickoffAt,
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
  } as unknown as NormalisedFixture;
}

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  "a match's stage through the polls (T-2008)",
  () => {
    let pool: Pool;
    let store: IngestStore;
    const written: string[] = [];

    type Owned = { stage_id: string | null; stage_source: string };
    const stageOf = async (fixtureId: string): Promise<Owned | undefined> =>
      (
        await pool.query<Owned>(`SELECT stage_id, stage_source FROM fixture WHERE id = $1`, [
          fixtureId,
        ])
      ).rows[0];

    const poll = (externalId: string, kickoffAt?: string) =>
      store.saveFixture('api_football', TARGET, match(externalId, kickoffAt), 'fixtures');

    async function created(externalId: string): Promise<string> {
      const fixtureId = (await poll(externalId)).fixtureId;
      if (fixtureId === undefined) throw new Error('the match was not written');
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
      const order = await pool.query<{ next: number }>(
        `SELECT coalesce(max(sort_order), 0) + 1 AS next FROM stage WHERE season_id = $1`,
        [PL_2025],
      );
      await pool.query(
        `INSERT INTO stage (id, season_id, name, kind, sort_order, legs)
         VALUES ($1, $2, $3, 'knockout', $4, 1)`,
        [STAGE, PL_2025, `T-2008 Clausura - Semi-finals ${RUN}`, order.rows[0]?.next],
      );
    });

    afterAll(async () => {
      if (pool === undefined) return;
      await pool.query(
        `DELETE FROM provider_mapping WHERE entity_type = 'fixture' AND internal_id = ANY($1::uuid[])`,
        [written],
      );
      await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [written]);
      await pool.query(`DELETE FROM stage WHERE id = $1`, [STAGE]);
      await pool.end();
    });

    it('takes back a stage the feed owns when the round names none', async () => {
      const externalId = `t2008-provider-${RUN}`;
      const fixtureId = await created(externalId);
      expect(await stageOf(fixtureId)).toEqual({ stage_id: null, stage_source: 'provider' });
      // A link written without the owner: the next poll derives no stage again.
      await pool.query(`UPDATE fixture SET stage_id = $2 WHERE id = $1`, [fixtureId, STAGE]);
      expect((await poll(externalId)).changed).toBeGreaterThan(0);
      expect(await stageOf(fixtureId)).toEqual({ stage_id: null, stage_source: 'provider' });
    });

    it('never moves a stage an administrator linked, until it is released', async () => {
      const externalId = `t2008-editor-${RUN}`;
      const fixtureId = await created(externalId);
      // What `catalog.mjs --link-stage` writes, with its audit row.
      await pool.query(`UPDATE fixture SET stage_id = $2, stage_source = 'editor' WHERE id = $1`, [
        fixtureId,
        STAGE,
      ]);
      const linked = { stage_id: STAGE, stage_source: 'editor' };

      // The same answer: kept, and nothing written.
      expect((await poll(externalId)).changed).toBe(0);
      expect(await stageOf(fixtureId)).toEqual(linked);
      // The rest of the answer is still the feed's: a moved kick-off is written.
      expect((await poll(externalId, '2026-03-13T21:00:00Z')).changed).toBeGreaterThan(0);
      expect(await stageOf(fixtureId)).toEqual(linked);

      // Released (`--release-stage`): the next poll derives it from the round again.
      await pool.query(`UPDATE fixture SET stage_source = 'provider' WHERE id = $1`, [fixtureId]);
      expect((await poll(externalId, '2026-03-13T21:00:00Z')).changed).toBeGreaterThan(0);
      expect(await stageOf(fixtureId)).toEqual({ stage_id: null, stage_source: 'provider' });
    });
  },
);
