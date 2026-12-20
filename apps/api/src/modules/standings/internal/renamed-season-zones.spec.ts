import { randomUUID } from 'node:crypto';
import { leagueZonesFor, type LeagueZoneEntry } from '@fmip/contracts';
import leagueZoneList from '@fmip/contracts/zones/league-zones.json';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PostgresStandingsStore } from './standings-store';

/**
 * rev-2026-12-20-05 (T-2188, D-532): the committed league list keys a season
 * by the providers' label (`2026/27`). A season an administrator renamed
 * (`catalog.mjs --set-season-label`, "2026/27" shown as "2026") keeps that
 * label in `provider_label`, and `listKey` reads it, so the Brasileirão
 * keeps its zones and its ranking after the rename.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const LIST = leagueZoneList as LeagueZoneEntry[];

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'a renamed season keeps its zones (T-2188)',
  () => {
    let pool: Pool;
    let store: PostgresStandingsStore;
    const competition = randomUUID();
    const renamed = randomUUID();
    const plain = randomUUID();

    beforeAll(async () => {
      pool = new Pool({ connectionString: DATABASE_URL });
      store = new PostgresStandingsStore(pool);
      await pool.query(
        `INSERT INTO competition (id, name, kind, scope, gender, country_id)
         SELECT $1, 'T-2188 Série A', 'league', 'domestic', 'men', id FROM country WHERE code = 'BRA'`,
        [competition],
      );
      await pool.query(
        `INSERT INTO season (id, competition_id, label, provider_label, start_date, end_date, is_current)
         VALUES ($1, $3, '2026', '2026/27', '2026-01-28', '2026-12-06', false),
                ($2, $3, '2025/26', NULL, '2025-03-29', '2025-12-07', false)`,
        [renamed, plain, competition],
      );
    });

    afterAll(async () => {
      if (pool === undefined) return;
      await pool.query(`DELETE FROM season WHERE id = ANY($1::uuid[])`, [[renamed, plain]]);
      await pool.query(`DELETE FROM competition WHERE id = $1`, [competition]);
      await pool.end();
    });

    it('looks the renamed season up by the providers’ label, and finds its zones', async () => {
      const key = await store.listKey(renamed);
      expect(key?.label).toBe('2026/27');
      expect(key?.competition.country).toBe('BRA');
      if (key === null) throw new Error('no key');
      expect(leagueZonesFor(LIST, key.competition, key.label).state).toBe('listed');
      // Its own label alone would have lost them.
      expect(leagueZonesFor(LIST, key.competition, '2026')).toEqual({
        state: 'not_listed',
        reason: 'season_not_listed',
      });
    });

    it('reads a season never renamed by its own label', async () => {
      expect((await store.listKey(plain))?.label).toBe('2025/26');
    });
  },
);
