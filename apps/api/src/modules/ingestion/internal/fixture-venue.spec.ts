import { randomUUID } from 'node:crypto';
import type { NormalisedFixture } from '@fmip/ingestion';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { IngestStore, type PollTarget, type RefResolver } from './ingest-store';

/**
 * A match's ground through the polls (T-1983, D-471; aud-2026-11-27-01): an
 * answer that names no ground used to clear the one we knew, unlike the
 * referee. Now it keeps it; an answer naming another ground we hold still
 * replaces it, and one naming a ground we cannot identify leaves none.
 */
const DATABASE_URL = process.env.DATABASE_URL;

const PREMIER_LEAGUE = '00000000-0000-4000-8000-000000000201';
const PL_2025 = '00000000-0000-4000-8000-000000000302';
const UNITED = '00000000-0000-4000-8000-000000000601';
const LIVERPOOL = '00000000-0000-4000-8000-000000000602';
const GROUND_A = randomUUID();
const GROUND_B = randomUUID();

const TARGET: PollTarget = {
  competitionId: PREMIER_LEAGUE,
  competitionExternalId: 't1983-league',
  seasonId: PL_2025,
  seasonLabel: '2025/26',
  seasonStart: '2025-08-15',
  seasonEnd: '2026-05-24',
};

const KNOWN: Record<string, string> = {
  'team:united': UNITED,
  'team:liverpool': LIVERPOOL,
  'venue:t1983-ground-a': GROUND_A,
  'venue:t1983-ground-b': GROUND_B,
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

type Venue = NormalisedFixture['venue'];

function match(externalId: string, venue: Venue): NormalisedFixture {
  return {
    externalId,
    competition: { externalId: 'another-league', name: 'Premier League' },
    season: { label: '2025/26', startYear: 2025 },
    stage: null,
    round: null,
    kickoffAt: '2026-03-13T20:00:00Z',
    status: 'scheduled',
    minute: null,
    home: { externalId: 'liverpool', name: 'liverpool' },
    away: { externalId: 'united', name: 'united' },
    venue,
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

const groundA: Venue = { externalId: 't1983-ground-a', name: 'Ground A', city: 'Town' };
const groundB: Venue = { externalId: 't1983-ground-b', name: 'Ground B', city: 'Elsewhere' };

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  "a match's ground through the polls (T-1983)",
  () => {
    let pool: Pool;
    let store: IngestStore;
    const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-6);
    const written: string[] = [];

    async function venueOf(fixtureId: string): Promise<string | null> {
      const { rows } = await pool.query<{ venue_id: string | null }>(
        `SELECT venue_id FROM fixture WHERE id = $1`,
        [fixtureId],
      );
      return rows[0]?.venue_id ?? null;
    }

    /** The first poll of a match: its row, and the mapping `link` would write. */
    async function created(externalId: string, venue: Venue): Promise<string> {
      const first = await store.saveFixture(
        'api_football',
        TARGET,
        match(externalId, venue),
        'fixtures',
      );
      const fixtureId = first.fixtureId;
      if (fixtureId === undefined) throw new Error('the match was not written');
      written.push(fixtureId);
      await pool.query(
        `INSERT INTO provider_mapping (provider, entity_type, external_id, internal_id)
         VALUES ('api_football', 'fixture', $1, $2)`,
        [externalId, fixtureId],
      );
      return fixtureId;
    }

    const poll = (externalId: string, venue: Venue) =>
      store.saveFixture('api_football', TARGET, match(externalId, venue), 'fixtures');

    beforeAll(async () => {
      pool = new Pool({ connectionString: DATABASE_URL });
      store = new IngestStore(pool, RESOLVER);
      await pool.query(
        `INSERT INTO venue (id, name, city) VALUES ($1, 'Ground A', 'Town'), ($2, 'Ground B', 'Elsewhere')`,
        [GROUND_A, GROUND_B],
      );
    });

    afterAll(async () => {
      if (pool === undefined) return;
      await pool.query(
        `DELETE FROM provider_mapping WHERE entity_type = 'fixture' AND internal_id = ANY($1::uuid[])`,
        [written],
      );
      await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [written]);
      await pool.query(`DELETE FROM venue WHERE id = ANY($1::uuid[])`, [[GROUND_A, GROUND_B]]);
      await pool.end();
    });

    it('a first answer without a ground writes none', async () => {
      const fixtureId = await created(`t1983-none-${RUN}`, null);
      expect(await venueOf(fixtureId)).toBeNull();

      // Still none after another answer without one, and nothing was written.
      expect((await poll(`t1983-none-${RUN}`, null)).changed).toBe(0);
      expect(await venueOf(fixtureId)).toBeNull();
    });

    it('keeps the ground when an answer names none, and writes nothing', async () => {
      const externalId = `t1983-kept-${RUN}`;
      const fixtureId = await created(externalId, groundA);
      expect(await venueOf(fixtureId)).toBe(GROUND_A);

      const write = await poll(externalId, null);
      expect(write.changed).toBe(0);
      expect(await venueOf(fixtureId)).toBe(GROUND_A);
    });

    it('replaces the ground when an answer names another we hold', async () => {
      const externalId = `t1983-moved-${RUN}`;
      const fixtureId = await created(externalId, groundA);

      const write = await poll(externalId, groundB);
      expect(write.changed).toBeGreaterThan(0);
      expect(await venueOf(fixtureId)).toBe(GROUND_B);

      // A ground we did not know until now (a first answer without one) is written too.
      const later = `t1983-later-${RUN}`;
      const laterId = await created(later, null);
      expect((await poll(later, groundA)).changed).toBeGreaterThan(0);
      expect(await venueOf(laterId)).toBe(GROUND_A);
    });

    it('leaves no ground when an answer names one we cannot identify', async () => {
      const queued = `t1983-queued-${RUN}`;
      const queuedId = await created(queued, groundA);
      await poll(queued, { externalId: 't1983-unknown-ground', name: 'Batumi', city: 'Batumi' });
      expect(await venueOf(queuedId)).toBeNull();

      const nameOnly = `t1983-name-only-${RUN}`;
      const nameOnlyId = await created(nameOnly, groundA);
      await poll(nameOnly, { externalId: null, name: 'Ground A', city: 'Town' });
      expect(await venueOf(nameOnlyId)).toBeNull();
    });
  },
);
