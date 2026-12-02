import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * The round rule -- the season's stage named as a match's round or as its
 * first words, the longest name first -- is written three times (T-2010,
 * rev-2026-12-02-02): `IngestStore.stageId` (what every poll derives),
 * `catalog.mjs`'s `roundStageOf` (`--release-stage`) and data-audit
 * invariant R9. Each is marked `round-stage-rule`. This spec holds the three
 * to one text, and, against the real schema, to one set of cases, so a change
 * to the poll's rule that is not made in its twins fails here rather than
 * turning R9 into a false alarm or a release into a stage the next poll
 * takes back.
 */

const ROOT = join(__dirname, '..', '..', '..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');

/** The first `SELECT ... LIMIT 1` after the file's `round-stage-rule` marker. */
function twin(path: string): string {
  const file = read(path);
  const at = file.indexOf('round-stage-rule');
  expect(at, `${path} has no round-stage-rule marker`).toBeGreaterThan(-1);
  const sql = /SELECT [\s\S]*?LIMIT 1/.exec(file.slice(at))?.[0];
  expect(sql, `${path}: no query after the marker`).toBeDefined();
  return sql!;
}

const TWINS = {
  ingestion: 'apps/api/src/modules/ingestion/internal/ingest-store.ts',
  catalog: 'packages/db/scripts/catalog.mjs',
  r9: '.claude/skills/data-audit/invariants.sql',
} as const;

/** The predicate in one spelling: R9's aliases (`d.`, `f.season_id`, `f.round`) read as parameters. */
function predicate(sql: string): string {
  return sql
    .replace(/\s+/g, ' ')
    .replace(/d\.season_id = f\.season_id/g, 'season_id = $1')
    .replace(/f\.round/g, '$2')
    .replace(/\bd\.name\b/g, 'name')
    .replace(/^SELECT .*? FROM stage(?: d)? /, '');
}

const RULE =
  "WHERE season_id = $1 AND ($2 = name OR left($2, length(name) + 3) = name || ' - ') " +
  'ORDER BY length(name) DESC LIMIT 1';

describe('the round rule and its twins (T-2010)', () => {
  it.each(Object.entries(TWINS))('%s holds the rule as the poll does', (_name, path) => {
    expect(predicate(twin(path))).toBe(RULE);
  });
});

const DATABASE_URL = process.env.DATABASE_URL;

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'the round rule and its twins, on one set of cases (T-2010)',
  () => {
    let pool: pg.Pool;
    const competition = randomUUID();
    const season = randomUUID();
    const stages = [
      'League A',
      'League A - 3',
      'Clausura - Semi-finals',
      'Apertura',
      'Regular Season',
    ].map((name, i) => ({ id: randomUUID(), name, order: i + 1 }));
    const idOf = (name: string | null) =>
      name === null ? null : stages.find((s) => s.name === name)!.id;

    /** Round, and the stage every twin must derive from it. */
    const CASES: [string, string | null][] = [
      ['League A', 'League A'],
      ['League A - 1', 'League A'],
      ['League A - 3', 'League A - 3'],
      ['League A - 3 - replay', 'League A - 3'],
      ['League AB - 1', null],
      ['Semi-finals', null],
      ['Clausura - Semi-finals', 'Clausura - Semi-finals'],
      ['Apertura - Round of 16', 'Apertura'],
      ['Regular Season - 12', 'Regular Season'],
      ['Matchday 3', null],
    ];

    beforeAll(async () => {
      pool = new pg.Pool({ connectionString: DATABASE_URL });
      await pool.query(
        `INSERT INTO competition (id, name, kind, scope, gender)
         VALUES ($1, $2, 'cup', 'continental', 'men')`,
        [competition, `T-2010 Twins ${competition.slice(0, 8)}`],
      );
      await pool.query(
        `INSERT INTO season (id, competition_id, label, start_date, end_date, is_current)
         VALUES ($1, $2, '2026/27', '2026-07-01', '2027-05-30', false)`,
        [season, competition],
      );
      for (const s of stages) {
        await pool.query(
          `INSERT INTO stage (id, season_id, name, kind, sort_order, legs)
           VALUES ($1, $2, $3, 'knockout', $4, 1)`,
          [s.id, season, s.name, s.order],
        );
      }
    });

    afterAll(async () => {
      await pool.query(`DELETE FROM stage WHERE season_id = $1`, [season]);
      await pool.query(`DELETE FROM season WHERE id = $1`, [season]);
      await pool.query(`DELETE FROM competition WHERE id = $1`, [competition]);
      await pool.end();
    });

    /** Each twin's own text, run as it runs: two parameters, or R9's LATERAL over a match. */
    const derive = {
      ingestion: twin(TWINS.ingestion),
      catalog: twin(TWINS.catalog),
      r9: `SELECT d.id FROM (SELECT $1::uuid AS season_id, $2::text AS round) f
             LEFT JOIN LATERAL (${twin(TWINS.r9)}) d ON true`,
    };

    it.each(CASES)('round "%s" reaches %s in every twin', async (round, expected) => {
      for (const [name, sql] of Object.entries(derive)) {
        const { rows } = await pool.query<{ id: string | null }>(sql, [season, round]);
        expect(rows[0]?.id ?? null, name).toBe(idOf(expected));
      }
    });
  },
);
