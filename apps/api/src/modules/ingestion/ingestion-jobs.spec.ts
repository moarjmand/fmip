import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { Pool } from 'pg';
import {
  ReplayTransport,
  createApiFootballAdapter,
  loadScenarios,
  recordingsDir,
} from '@fmip/ingestion';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { MatchAlertsService } from '../match-alerts/match-alerts.service';
import { CoverageService } from './coverage.service';
import { IngestionJobsService } from './ingestion-jobs.service';
import { IngestionModule } from './ingestion.module';
import { currentBudgetTier } from './internal/budget-tier';
import { IngestStore, type RefResolver } from './internal/ingest-store';
import { INGESTION_SOURCES, type IngestionSources } from './internal/sources';

// The scheduled jobs against the real schema, on the replay source (D-049):
// the real API-Football adapter, its committed recordings, the real entity
// resolver and the real writers, with no key and no network.
//
// The acceptance criterion for T-026 is "jobs are idempotent; a replay changes
// nothing", and that is what the second run of every job asserts: itemsWritten
// must be zero, because every upsert carries a WHERE ... IS DISTINCT FROM.
const DATABASE_URL = process.env.DATABASE_URL;
// The first post-match run writes a whole match and its alerts: 2.3-2.6 s on
// CI, so a busy runner passed the default 5 s, and the runs after it found
// the job still at work (T-1639). The other database suites allow 30 s too.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

// The recordings are the 2023/24 Premier League opening weekend. Burnley v
// Manchester City (fixture 1035037) is the one with a lineup and a detail.
const SEASON_LABEL = '2023/24';
const KICKOFF = '2023-08-11T19:00:00Z';
const AFTER_KICKOFF = new Date('2023-08-11T20:00:00Z');

const SEASON = randomUUID();
const STAGE = randomUUID();
const VENUE = randomUUID();
const BURNLEY = randomUUID();
const CITY = randomUUID();
const HAALAND = randomUUID();
const RODRI = randomUUID();
const DE_BRUYNE = randomUUID();
// Listed by the provider as missing the match with a thigh injury (T-103).
const OBAFEMI = randomUUID();

/** The provider ids in the recordings, and the rows we map them to. */
const TEAM_IDS: [string, string][] = [
  ['44', BURNLEY],
  ['50', CITY],
];
const PERSON_IDS: [string, string][] = [
  ['1100', HAALAND],
  ['44', RODRI],
  ['629', DE_BRUYNE],
];

/**
 * Every provider id the recordings carry (T-1995): each `id` in every recorded
 * answer -- clubs, players, grounds, matches, leagues -- and the `coach:` form
 * the adapter gives a coach's. The jobs here are driven by these answers
 * alone, so no other api_football row can be one they write, queue or resolve:
 * besides the rows it writes itself, this spec takes over, counts and clears
 * only rows under these ids. Every other api_football row belongs to a suite
 * running beside it: CI runs every package's tests at once against one
 * database, and `packages/db`'s catalogue specs map and queue their own clubs
 * under ids in the 900 millions. Taking every api_football team mapping over
 * is how `catalog-colour.spec.ts` lost its club between two `catalog.mjs`
 * commands ("No team is mapped") and `catalog-national.spec.ts` the national
 * team it had just adopted, and deleting every queue row first seen during
 * the run is how `catalog-ignore.spec.ts` lost its queue. The list is wider
 * than what the jobs can write, and that is safe: an id here that no job
 * writes matches no row of this run's.
 */
function recordedIds(): string[] {
  const ids = new Set<string>();
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) walk(item);
      return;
    }
    if (value === null || typeof value !== 'object') return;
    for (const [key, child] of Object.entries(value)) {
      if (key === 'id' && (typeof child === 'number' || typeof child === 'string')) {
        ids.add(String(child));
        ids.add(`coach:${child}`);
      } else {
        walk(child);
      }
    }
  };
  for (const scenario of loadScenarios(recordingsDir('api_football'))) {
    for (const request of scenario.requests) walk(request.body);
  }
  return [...ids].sort();
}
const RECORDED_IDS = recordedIds();

interface PollRow {
  window_from: string | null;
  window_to: string | null;
  window_polled_at: Date | null;
  season_polled_at: Date | null;
}

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('ingestion jobs', () => {
  let pool: Pool;
  let jobs: IngestionJobsService;
  let coverage: CoverageService;
  let sources: IngestionSources;
  let alerts: MatchAlertsService;
  let close: () => Promise<void>;
  let competitionId: string;
  const mappings: string[] = [];
  /**
   * Mappings this spec has to take over for the length of the run.
   *
   * The recordings carry the provider's real ids, so the rows below are the
   * provider's real ids, and a development database that has had a real
   * catalogue built in it (T-029) already holds them -- pointing at real clubs
   * rather than this spec's fixtures. Borrowing them and putting them back is
   * the only way both can live in one database. CI holds none of them but the
   * seed's, which stay, so it borrows nothing; and an id no recording carries
   * is never borrowed (T-1995).
   */
  const borrowed: { entity_type: string; external_id: string; internal_id: string }[] = [];
  const startedAt = new Date();

  beforeAll(async () => {
    process.env.INGESTION_SOURCE = 'replay';
    delete process.env.INGESTION_SCHEDULE;

    pool = new Pool({ connectionString: DATABASE_URL });

    // The seed maps API-Football's league 39 to the Premier League row; the
    // recordings are for that league, so the job polls what the seed declared.
    const { rows } = await pool.query<{ internal_id: string }>(
      `SELECT internal_id FROM provider_mapping
        WHERE provider = 'api_football' AND entity_type = 'competition' AND external_id = '39'`,
    );
    competitionId = rows[0]?.internal_id ?? '';
    expect(competitionId, 'the development seed must be loaded').not.toBe('');

    await pool.query(
      `INSERT INTO season (id, competition_id, label, start_date, end_date, is_current)
       VALUES ($1, $2, $3, '2023-08-11', '2024-05-19', false)`,
      [SEASON, competitionId, SEASON_LABEL],
    );
    await pool.query(
      `INSERT INTO stage (id, season_id, name, kind, sort_order)
       VALUES ($1, $2, 'Regular Season', 'league', 1)`,
      [STAGE, SEASON],
    );
    await pool.query(`INSERT INTO venue (id, name, city) VALUES ($1, 'Turf Moor', 'Burnley')`, [
      VENUE,
    ]);
    await pool.query(
      `INSERT INTO team (id, name, kind, gender) VALUES ($1, 'Burnley', 'club', 'men'),
                                                       ($2, 'Manchester City', 'club', 'men')`,
      [BURNLEY, CITY],
    );
    await pool.query(
      `INSERT INTO person (id, full_name) VALUES ($1, 'Erling Haaland'), ($2, 'Rodri'), ($3, 'Kevin De Bruyne'), ($4, 'Michael Obafemi')`,
      [HAALAND, RODRI, DE_BRUYNE, OBAFEMI],
    );

    const map = async (
      entityType: string,
      externalId: string,
      internalId: string,
    ): Promise<void> => {
      const taken = await pool.query<{ internal_id: string }>(
        `DELETE FROM provider_mapping
          WHERE provider = 'api_football' AND entity_type = $1 AND external_id = $2
          RETURNING internal_id`,
        [entityType, externalId],
      );
      if (taken.rows[0] !== undefined) {
        borrowed.push({
          entity_type: entityType,
          external_id: externalId,
          internal_id: taken.rows[0].internal_id,
        });
      }
      const id = randomUUID();
      mappings.push(id);
      await pool.query(
        `INSERT INTO provider_mapping (id, provider, entity_type, external_id, internal_id)
         VALUES ($1, 'api_football', $2, $3, $4)`,
        [id, entityType, externalId, internalId],
      );
    };
    await map('venue', '512', VENUE);
    for (const [externalId, internalId] of TEAM_IDS) await map('team', externalId, internalId);
    for (const [externalId, internalId] of PERSON_IDS) await map('person', externalId, internalId);
    await map('person', '18957', OBAFEMI);

    // And take over every other api_football team mapping the recordings
    // carry, for the length of the run. What this spec asserts is a world where
    // exactly the clubs above are known: one fixture written and the other
    // nine queued, a table that names the clubs it cannot place, coverage
    // computed from that much and no more. A database where a real catalogue
    // has been built (T-029) knows all twenty, and every one of those
    // assertions reads differently -- not because the code changed, but
    // because the world did. A developer's machine keeps its catalogue and
    // gets it back below.
    // Only ids the recordings carry (T-1995, `RECORDED_IDS`): a mapping under
    // any other id cannot change a job here, and in CI it is another suite's,
    // written a moment ago and read again a moment later.
    // The seed's own mappings stay: `ingestion.spec.ts` runs in another worker
    // against this database and resolves one of them, and a row taken from
    // under it would flake a suite that has nothing to do with this one. The
    // seed's ids are the fixed range; everything else here was adopted.
    expect(RECORDED_IDS).toEqual(
      expect.arrayContaining([...TEAM_IDS, ...PERSON_IDS].map(([externalId]) => externalId)),
    );
    const others = await pool.query<{ external_id: string; internal_id: string }>(
      `DELETE FROM provider_mapping
        WHERE provider = 'api_football' AND entity_type = 'team'
          AND external_id = ANY($1::text[])
          AND NOT (external_id = ANY($2::text[]))
          AND internal_id::text NOT LIKE '00000000-0000-4000-8000-%'
        RETURNING external_id, internal_id`,
      [RECORDED_IDS, TEAM_IDS.map(([externalId]) => externalId)],
    );
    for (const row of others.rows) {
      borrowed.push({
        entity_type: 'team',
        external_id: row.external_id,
        internal_id: row.internal_id,
      });
    }

    // No HTTP surface here: the jobs are driven directly. `init()` still runs
    // the lifecycle hooks, which is how the scheduler proves it stays off.
    const moduleRef = await Test.createTestingModule({
      imports: [DatabaseModule, IngestionModule],
    }).compile();
    await moduleRef.init();
    jobs = moduleRef.get(IngestionJobsService);
    coverage = moduleRef.get(CoverageService);
    sources = moduleRef.get<IngestionSources>(INGESTION_SOURCES);
    alerts = moduleRef.get(MatchAlertsService, { strict: false });
    close = () => moduleRef.close();
  });

  afterAll(async () => {
    if (pool === undefined) return;
    await pool.query(`DELETE FROM coverage_profile WHERE season_id = $1`, [SEASON]);
    // Only what this run made: the mappings it wrote itself, and the fixture
    // mappings the jobs wrote for this spec's season -- read before the
    // fixtures go. The second clause used to take every api_football fixture
    // mapping in the database, which destroys a development catalogue; then
    // every one first seen since this run started, which still took the
    // mappings suites running beside it in CI had just written (T-1342: the
    // two ids data-quality.http.spec.ts gives one fixture vanished between
    // two of its sweeps, and five of its tests failed).
    await pool.query(
      `DELETE FROM provider_mapping WHERE id = ANY($1::uuid[])
          OR (provider = 'api_football' AND entity_type = 'fixture'
              AND internal_id IN (SELECT id FROM fixture WHERE season_id = $2))`,
      [mappings, SEASON],
    );
    await pool.query(`DELETE FROM fixture WHERE season_id = $1`, [SEASON]);
    // Give back whatever this run took over.
    for (const row of borrowed) {
      await pool.query(
        `INSERT INTO provider_mapping (provider, entity_type, external_id, internal_id)
         VALUES ('api_football', $1, $2, $3)
         ON CONFLICT DO NOTHING`,
        [row.entity_type, row.external_id, row.internal_id],
      );
    }
    // Everything this run queued, and nothing else: `ingestion.spec.ts` runs in
    // another worker against the same database and owns the id 9999, and the
    // catalogue specs of `packages/db` queue ids no recording carries (T-1995).
    await pool.query(
      `DELETE FROM unresolved_entity
        WHERE provider = 'api_football' AND external_id <> '9999' AND first_seen_at >= $1
          AND external_id = ANY($2::text[])`,
      [startedAt, RECORDED_IDS],
    );
    await pool.query(`DELETE FROM ingest_run WHERE provider = 'api_football'`);
    await pool.query(`DELETE FROM stage WHERE id = $1`, [STAGE]);
    await pool.query(`DELETE FROM season WHERE id = $1`, [SEASON]);
    await pool.query(`DELETE FROM person WHERE id = ANY($1::uuid[])`, [
      [HAALAND, RODRI, DE_BRUYNE, OBAFEMI],
    ]);
    await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [[BURNLEY, CITY]]);
    await pool.query(`DELETE FROM venue WHERE id = $1`, [VENUE]);
    await pool.end();
    await close?.();
  });

  async function count(sql: string, params: unknown[] = []): Promise<number> {
    const { rows } = await pool.query<{ n: string }>(sql, params);
    return Number(rows[0]?.n ?? 0);
  }

  it('writes the fixtures it can resolve, queues the ids it cannot, and writes nothing twice', async () => {
    const first = await jobs.fixtures();
    expect(first.provider).toBe('api_football');
    expect(first.itemsSeen).toBe(10);
    expect(first.itemsWritten).toBeGreaterThan(0);
    // Only Burnley v Manchester City has both teams mapped. The other nine are
    // not invented: their provider ids go to the review queue and are named.
    expect(first.partial).toContain('have no mapping and are queued for review');
    // Each queued club says which competition it was seen in, which is how
    // the catalogue tells a national team from a club (T-1332, D-179).
    const queued = await pool.query<{ seen_in: string | null }>(
      `SELECT DISTINCT payload->>'seenIn' AS seen_in FROM unresolved_entity
        WHERE provider = 'api_football' AND entity_type = 'team' AND external_id <> '9999'
          AND last_seen_at >= $1 AND external_id = ANY($2::text[])`,
      [startedAt, RECORDED_IDS],
    );
    expect(queued.rows).toEqual([{ seen_in: competitionId }]);

    const fixtures = await count(`SELECT count(*)::text AS n FROM fixture WHERE season_id = $1`, [
      SEASON,
    ]);
    expect(fixtures).toBe(1);

    const { rows } = await pool.query<{
      id: string;
      status: string;
      kickoff_at: Date;
      round: string;
      stage_id: string;
      venue_id: string;
    }>(
      `SELECT id, status, kickoff_at, round, stage_id, venue_id FROM fixture WHERE season_id = $1`,
      [SEASON],
    );
    expect(rows[0]).toMatchObject({ status: 'finished', stage_id: STAGE, venue_id: VENUE });
    expect(rows[0]?.kickoff_at.toISOString()).toBe(new Date(KICKOFF).toISOString());

    expect(
      await count(`SELECT count(*)::text AS n FROM fixture_participant WHERE fixture_id = $1`, [
        rows[0]?.id,
      ]),
    ).toBe(2);
    const scores = await pool.query<{ kind: string; home: number; away: number }>(
      `SELECT kind, home, away FROM fixture_score WHERE fixture_id = $1 ORDER BY kind`,
      [rows[0]?.id],
    );
    expect(scores.rows).toEqual(expect.arrayContaining([{ kind: 'full_time', home: 0, away: 3 }]));

    // The mapping for the new fixture exists, so the next run recognises it.
    expect(
      await count(
        `SELECT count(*)::text AS n FROM provider_mapping
          WHERE provider = 'api_football' AND entity_type = 'fixture' AND external_id = '1035037'`,
      ),
    ).toBe(1);

    // The acceptance criterion: the same recording, replayed, changes nothing.
    const poll = `SELECT window_from::text, window_to::text, window_polled_at, season_polled_at
                    FROM season_fixture_poll WHERE season_id = $1 AND provider = 'api_football'`;
    const before = (await pool.query<PollRow>(poll, [SEASON])).rows;
    const second = await jobs.fixtures();
    expect(second.itemsSeen).toBe(10);
    expect(second.itemsWritten).toBe(0);
    // ...except when the season's list was last answered: one row per season
    // and provider, moved once per run, the match page's "checked" (T-1371).
    const after = (await pool.query<PollRow>(poll, [SEASON])).rows;
    expect(before).toHaveLength(1);
    expect(after).toHaveLength(1);
    expect(after[0]?.window_from).not.toBeNull();
    expect(after[0]!.window_to! >= after[0]!.window_from!).toBe(true);
    expect(after[0]?.season_polled_at).toBeNull();
    expect(after[0]!.window_polled_at!.getTime()).toBeGreaterThanOrEqual(
      before[0]!.window_polled_at!.getTime(),
    );
    expect(
      await count(`SELECT count(*)::text AS n FROM fixture WHERE season_id = $1`, [SEASON]),
    ).toBe(1);
  });

  it('skips a match whose side a reviewer set aside, and does not call the run partial (T-1338)', async () => {
    // The nine clubs the first run queued, set aside as not ours to model.
    const { rows: queued } = await pool.query<{ id: string }>(
      `UPDATE unresolved_entity
          SET status = 'ignored', resolved_by = 'spec', resolved_at = now(),
              resolution_note = 'T-1338 spec'
        WHERE provider = 'api_football' AND entity_type = 'team' AND status = 'pending'
          AND external_id <> '9999' AND last_seen_at >= $1 AND external_id = ANY($2::text[])
        RETURNING id`,
      [startedAt, RECORDED_IDS],
    );
    expect(queued.length).toBeGreaterThan(0);
    try {
      const report = await jobs.fixtures();
      expect(report.itemsSeen).toBe(10);
      expect(report.partial ?? '').not.toContain('queued for review');
      // Still only the one match both of whose sides are ours.
      expect(
        await count(`SELECT count(*)::text AS n FROM fixture WHERE season_id = $1`, [SEASON]),
      ).toBe(1);
    } finally {
      // Back in the queue: the runs below read a world with them waiting.
      await pool.query(
        `UPDATE unresolved_entity
            SET status = 'pending', resolved_by = NULL, resolved_at = NULL, resolution_note = NULL
          WHERE id = ANY($1::uuid[])`,
        [queued.map((row) => row.id)],
      );
    }
  });

  it('backfills a season through the same writer, and says so in the run', async () => {
    // On the replay source the window is the recording's own either way, so
    // what this proves is the rest of it: the backfill is the fixtures job
    // with a wider window, it goes through one writer, and the run it records
    // is a `fixtures` run that names itself `backfill` -- so a maintainer
    // reading `/health/ingestion` sees it beside every other run rather than
    // wondering where it went.
    const report = await jobs.backfill();
    expect(report.job).toBe('fixtures');
    expect(report.provider).toBe('api_football');
    expect(report.itemsSeen).toBe(10);

    const { rows } = await pool.query<{ scope: string | null; status: string }>(
      `SELECT scope, status FROM ingest_run
        WHERE provider = 'api_football' AND job = 'fixtures' AND started_at >= $1
        ORDER BY started_at DESC LIMIT 1`,
      [startedAt],
    );
    expect(rows[0]?.scope).toBe('backfill');
    expect(rows[0]?.status).not.toBe('running');

    // And a wider window does not break T-026's criterion. It runs after the
    // fixtures job above, over the same season it already wrote, so a backfill
    // that changed anything here would be changing rows nobody asked it to.
    expect(report.itemsWritten).toBe(0);
    const again = await jobs.backfill();
    expect(again.itemsWritten).toBe(0);
  });

  it('backfills a past season by its label, and names it in the run', async () => {
    // The season this spec inserted is not current: only a label reaches it
    // (T-512). Through the same writer, so the rows it already holds stand.
    const report = await jobs.backfill(new Date(), SEASON_LABEL);
    expect(report.itemsSeen).toBe(10);
    expect(report.itemsWritten).toBe(0);
    // The recording's unmapped ids make every run here partial; not for want of a season.
    expect(report.partial ?? '').not.toContain('season labelled');
    const { rows } = await pool.query<{ scope: string | null }>(
      `SELECT scope FROM ingest_run
        WHERE provider = 'api_football' AND job = 'fixtures' AND started_at >= $1
        ORDER BY started_at DESC LIMIT 1`,
      [startedAt],
    );
    expect(rows[0]?.scope).toBe(`backfill ${SEASON_LABEL}`);

    // A label no competition holds is a partial run that says so, not a quiet nothing.
    const none = await jobs.backfill(new Date(), '1899/00');
    expect(none.itemsSeen).toBe(0);
    expect(none.partial).toContain('season labelled 1899/00');
  });

  it('writes incidents, statistics, periods and the formation after the whistle, once', async () => {
    // A just-finished match's alerts leave as soon as it is written, before the
    // coverage pass that closes the run (T-1419), not at the run's end.
    const dispatch = vi.spyOn(alerts, 'dispatch');
    const recompute = vi.spyOn(coverage, 'recomputeMany');
    const first = await jobs.postMatch(AFTER_KICKOFF);
    expect(first.itemsSeen, JSON.stringify(first)).toBe(1);
    expect(first.itemsWritten).toBeGreaterThan(0);
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(dispatch.mock.invocationCallOrder[0]).toBeLessThan(
      recompute.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY,
    );
    dispatch.mockRestore();
    recompute.mockRestore();

    const { rows } = await pool.query<{ id: string }>(
      `SELECT id FROM fixture WHERE season_id = $1`,
      [SEASON],
    );
    const fixtureId = rows[0]?.id;

    // Haaland's opener is there, credited to Manchester City, with Rodri's assist.
    const goals = await pool.query<{ minute: number; kind: string }>(
      `SELECT i.minute, i.kind FROM incident i WHERE i.fixture_id = $1 AND i.person_id = $2`,
      [fixtureId, HAALAND],
    );
    expect(goals.rows.length).toBeGreaterThan(0);
    expect(
      await count(
        `SELECT count(*)::text AS n FROM incident WHERE fixture_id = $1 AND related_person_id = $2`,
        [fixtureId, RODRI],
      ),
    ).toBe(1);

    expect(
      await count(`SELECT count(*)::text AS n FROM fixture_period WHERE fixture_id = $1`, [
        fixtureId,
      ]),
    ).toBe(2);
    expect(
      await count(
        `SELECT count(*)::text AS n FROM fixture_stat s
           JOIN fixture_participant p ON p.id = s.participant_id
          WHERE p.fixture_id = $1`,
        [fixtureId],
      ),
    ).toBeGreaterThan(0);

    const formations = await pool.query<{ formation: string | null }>(
      `SELECT formation FROM fixture_participant WHERE fixture_id = $1 ORDER BY side`,
      [fixtureId],
    );
    expect(formations.rows.every((r) => r.formation !== null)).toBe(true);

    // Players we have never identified are not written as blanks: only the three
    // mapped people appear in the line-up.
    expect(
      await count(
        `SELECT count(*)::text AS n FROM lineup l
           JOIN fixture_participant p ON p.id = l.participant_id
          WHERE p.fixture_id = $1`,
        [fixtureId],
      ),
    ).toBe(PERSON_IDS.length);

    // Each mapped player's numbers (T-101): Haaland's 80 minutes and two goals,
    // and nothing for the players nobody has identified.
    const haaland = await pool.query<{ metric: string; value: string }>(
      `SELECT s.metric, s.value::text FROM fixture_player_stat s
         JOIN fixture_participant p ON p.id = s.participant_id
        WHERE p.fixture_id = $1 AND s.person_id = $2`,
      [fixtureId, HAALAND],
    );
    const numbers = Object.fromEntries(haaland.rows.map((r) => [r.metric, Number(r.value)]));
    expect(numbers).toMatchObject({ minutes: 80, goals: 2, shots: 3, rating: 8.6 });
    expect(
      await count(
        `SELECT count(DISTINCT s.person_id)::text AS n FROM fixture_player_stat s
           JOIN fixture_participant p ON p.id = s.participant_id
          WHERE p.fixture_id = $1`,
        [fixtureId],
      ),
    ).toBe(PERSON_IDS.length);

    // Every row the detail wrote, by version: a replay neither rewrites (xmin)
    // nor locks (xmax) any of them (T-1374, D-192).
    const versions = async () => {
      const { rows } = await pool.query<{ row: string; xmin: string; xmax: string }>(
        `SELECT 'fixture ' || f.id AS row, f.xmin::text, f.xmax::text
           FROM fixture f WHERE f.id = $1
         UNION ALL
         SELECT 'participant ' || p.side, p.xmin::text, p.xmax::text
           FROM fixture_participant p WHERE p.fixture_id = $1
         UNION ALL
         SELECT 'score ' || s.kind, s.xmin::text, s.xmax::text
           FROM fixture_score s WHERE s.fixture_id = $1
         UNION ALL
         SELECT 'period ' || pe.kind, pe.xmin::text, pe.xmax::text
           FROM fixture_period pe WHERE pe.fixture_id = $1
         UNION ALL
         SELECT 'incident ' || i.sequence, i.xmin::text, i.xmax::text
           FROM incident i WHERE i.fixture_id = $1
         UNION ALL
         SELECT 'stat ' || p.side || ' ' || st.metric, st.xmin::text, st.xmax::text
           FROM fixture_stat st JOIN fixture_participant p ON p.id = st.participant_id
          WHERE p.fixture_id = $1
         UNION ALL
         SELECT 'lineup ' || l.person_id, l.xmin::text, l.xmax::text
           FROM lineup l JOIN fixture_participant p ON p.id = l.participant_id
          WHERE p.fixture_id = $1
         UNION ALL
         SELECT 'player ' || ps.person_id || ' ' || ps.metric, ps.xmin::text, ps.xmax::text
           FROM fixture_player_stat ps JOIN fixture_participant p ON p.id = ps.participant_id
          WHERE p.fixture_id = $1
         ORDER BY 1`,
        [fixtureId],
      );
      return rows;
    };
    const written = await versions();

    const second = await jobs.postMatch(AFTER_KICKOFF);
    expect(second.itemsSeen).toBe(1);
    expect(second.itemsWritten).toBe(0);
    expect(await versions()).toEqual(written);

    // One stored value changed in each table: the next ask puts back exactly
    // those rows and leaves every other row as it was.
    const tampered = await pool.query<{ row: string }>(
      `WITH score AS (
         UPDATE fixture_score SET home = home + 5
          WHERE fixture_id = $1 AND kind = 'full_time' RETURNING 'score ' || kind AS row
       ), period AS (
         UPDATE fixture_period SET added_minutes = coalesce(added_minutes, 0) + 7
          WHERE fixture_id = $1 AND kind = 'first_half' RETURNING 'period ' || kind AS row
       ), incident_row AS (
         UPDATE incident SET minute = minute + 1
          WHERE fixture_id = $1 AND person_id = $2 AND kind = 'goal'
            AND sequence = (SELECT min(sequence) FROM incident
                             WHERE fixture_id = $1 AND person_id = $2 AND kind = 'goal')
         RETURNING 'incident ' || sequence AS row
       ), stat AS (
         UPDATE fixture_stat st SET value = st.value + 100
           FROM fixture_participant p
          WHERE p.id = st.participant_id AND p.fixture_id = $1 AND p.side = 'home'
            AND st.metric = (SELECT min(s2.metric) FROM fixture_stat s2
                              WHERE s2.participant_id = p.id)
         RETURNING 'stat ' || p.side || ' ' || st.metric AS row
       ), lineup_row AS (
         UPDATE lineup l
            SET shirt_number = CASE WHEN l.shirt_number IS NULL THEN 77 ELSE l.shirt_number + 50 END
           FROM fixture_participant p
          WHERE p.id = l.participant_id AND p.fixture_id = $1 AND l.person_id = $2
         RETURNING 'lineup ' || l.person_id AS row
       ), player AS (
         UPDATE fixture_player_stat ps SET value = 0
           FROM fixture_participant p
          WHERE p.id = ps.participant_id AND p.fixture_id = $1 AND ps.person_id = $2
            AND ps.metric = 'goals'
         RETURNING 'player ' || ps.person_id || ' ' || ps.metric AS row
       )
       SELECT row FROM score UNION ALL SELECT row FROM period
       UNION ALL SELECT row FROM incident_row UNION ALL SELECT row FROM stat
       UNION ALL SELECT row FROM lineup_row UNION ALL SELECT row FROM player`,
      [fixtureId, HAALAND],
    );
    const changedRows = tampered.rows.map((r) => r.row).sort();
    expect(changedRows).toHaveLength(6);
    const beforeThird = await versions();

    const third = await jobs.postMatch(AFTER_KICKOFF);
    expect(third.itemsWritten).toBe(6);
    const afterThird = await versions();
    expect(afterThird.map((r) => r.row)).toEqual(beforeThird.map((r) => r.row));
    for (const [i, row] of afterThird.entries()) {
      const was = beforeThird[i]!;
      if (changedRows.includes(row.row)) expect(row.xmin, row.row).not.toBe(was.xmin);
      else expect(row, row.row).toEqual(was);
    }
    const restored = await pool.query<{ value: string }>(
      `SELECT ps.value::text FROM fixture_player_stat ps
         JOIN fixture_participant p ON p.id = ps.participant_id
        WHERE p.fixture_id = $1 AND ps.person_id = $2 AND ps.metric = 'goals'`,
      [fixtureId, HAALAND],
    );
    expect(Number(restored.rows[0]?.value)).toBe(2);

    // A row at a place the answer no longer fills -- what a list that shrank
    // leaves behind -- is deleted on the next ask, and nothing else moves
    // (T-1382; production fixture 1639651 showed a substitution twice).
    await pool.query(
      `INSERT INTO incident (fixture_id, person_id, kind, minute, sequence)
       VALUES ($1, $2, 'goal', 1, 999)`,
      [fixtureId, HAALAND],
    );
    // Read after the insert: its foreign-key check locks the fixture row
    // (`xmax`), which is the test's doing, not the writer's.
    const kept = (await versions()).filter((r) => r.row !== 'incident 999');
    const fourth = await jobs.postMatch(AFTER_KICKOFF);
    expect(fourth.itemsWritten).toBe(1);
    expect(
      await count(
        `SELECT count(*)::text AS n FROM incident WHERE fixture_id = $1 AND sequence = 999`,
        [fixtureId],
      ),
    ).toBe(0);
    expect(await versions()).toEqual(kept);
  });

  /**
   * A season backfill writes the fixture list and nothing after the whistle,
   * and the sweep above only asks about matches around now: without the
   * backlog, the first production deploy's 358 backfilled matches would never
   * have had incidents, statistics or expected goals (T-102).
   */
  it('asks once for the detail of a finished match it never detailed, however long ago', async () => {
    const { rows } = await pool.query<{ id: string }>(
      `SELECT id FROM fixture WHERE season_id = $1`,
      [SEASON],
    );
    const fixtureId = rows[0]?.id;
    expect(
      await count(`SELECT count(*)::text AS n FROM fixture_detail_fetch WHERE fixture_id = $1`, [
        fixtureId,
      ]),
      'the sweep above recorded its fetch',
    ).toBe(1);

    // As a backfill leaves it: finished, and never detailed.
    await pool.query(`DELETE FROM fixture_detail_fetch WHERE fixture_id = $1`, [fixtureId]);
    const weeksLater = new Date('2023-09-01T12:00:00Z');

    const first = await jobs.postMatch(weeksLater);
    expect(first.itemsSeen, JSON.stringify(first)).toBe(1);
    expect(
      await count(`SELECT count(*)::text AS n FROM fixture_detail_fetch WHERE fixture_id = $1`, [
        fixtureId,
      ]),
    ).toBe(1);

    // Once: a match asked about is not asked about again outside the window.
    const second = await jobs.postMatch(weeksLater);
    expect(second.itemsSeen).toBe(0);
  });

  /**
   * T-2022 (D-491): a match held in play long past its window was never asked
   * about again (Rayo Vallecano v Athletic Club, `live` for two months). The
   * live job now asks it by id with a back-off, and records the answer.
   */
  it('asks by id about a match held suspended past its window, with a back-off, and records the answer', async () => {
    const { rows } = await pool.query<{ id: string }>(
      `SELECT id FROM fixture WHERE season_id = $1`,
      [SEASON],
    );
    const fixtureId = rows[0]?.id;
    await pool.query(`UPDATE fixture SET status = 'suspended', minute = 25 WHERE id = $1`, [
      fixtureId,
    ]);
    await pool.query(`DELETE FROM fixture_in_play_ask WHERE fixture_id = $1`, [fixtureId]);
    const later = new Date('2023-09-01T12:00:00Z');
    const ask = async () =>
      (
        await pool.query<{
          asks: number;
          answered_status: string | null;
          answered_by: string | null;
        }>(
          `SELECT asks, answered_status, answered_by FROM fixture_in_play_ask WHERE fixture_id = $1`,
          [fixtureId],
        )
      ).rows[0];

    // Asked again a minute after a refused ask: the back-off holds it.
    await pool.query(
      `INSERT INTO fixture_in_play_ask (fixture_id, provider, first_asked_at, asked_at)
       VALUES ($1, 'api_football', $2, $2)`,
      [fixtureId, new Date(later.getTime() - 60_000)],
    );
    const held = await jobs.live(later);
    expect(held.itemsSeen, 'asked a minute ago').toBe(0);
    expect((await ask())?.asks).toBe(1);

    // Fifteen minutes on: asked by id; the recorded answer is the full time,
    // written as the live job's, so D-486's guard never holds it back.
    const store = (jobs as unknown as { store: IngestStore }).store;
    const saves = vi.spyOn(store, 'saveFixture');
    const first = await jobs.live(new Date(later.getTime() + 15 * 60_000));
    expect(saves.mock.calls.map((c) => c[3])).toEqual(['live']);
    saves.mockRestore();
    expect(first.itemsSeen, JSON.stringify(first)).toBe(1);
    expect(await ask()).toEqual({ asks: 2, answered_status: 'finished', answered_by: 'fixture' });
    const { rows: after } = await pool.query<{ status: string }>(
      `SELECT status FROM fixture WHERE id = $1`,
      [fixtureId],
    );
    expect(after[0]?.status).toBe('finished');

    // Finished: no longer held in play, so nothing is asked.
    const second = await jobs.live(new Date(later.getTime() + 60 * 60_000));
    expect(second.itemsSeen).toBe(0);
  });

  /**
   * T-2018 (D-486): each post-match run spent 200 backlog asks while matches
   * were in play, and the live tick waited behind it. While a covered match is
   * in play or kicks off within 30 minutes, the backlog is held to twenty; in
   * a quiet hour it is the deployment's batch.
   */
  it('holds the backlog to twenty while a covered match is on, and not otherwise', async () => {
    type Internals = {
      backlogBatch: number;
      store: IngestStore;
      detailBacklog: (...args: unknown[]) => Promise<unknown[]>;
    };
    const internals = jobs as unknown as Internals;
    const batch = internals.backlogBatch;
    internals.backlogBatch = 200;
    const backlog = vi.spyOn(internals, 'detailBacklog');
    const windowRows = vi.spyOn(internals.store, 'fixtureExternalIds');
    const quiet = new Date('2023-09-01T12:00:00Z');
    try {
      await jobs.postMatch(quiet);
      expect(backlog.mock.calls.at(-1)?.[4], 'nothing in the window').toBe(200);

      windowRows.mockImplementationOnce(async () => [
        {
          externalId: 'not-asked',
          fixtureId: randomUUID(),
          status: 'scheduled',
          kickoffAt: new Date(quiet.getTime() + 10 * 60 * 1000).toISOString(),
          detailFetchedAt: null,
        },
      ]);
      await jobs.postMatch(quiet);
      expect(backlog.mock.calls.at(-1)?.[4], 'a kick-off ten minutes away').toBe(20);
    } finally {
      backlog.mockRestore();
      windowRows.mockRestore();
      internals.backlogBatch = batch;
    }
  });

  /**
   * T-2018 review (rev-2026-12-04-02): the live tick now runs beside the
   * fixtures job, so a list fetched before a goal or a full-time can be
   * written after it. In the live window, that older answer never moves the
   * match's status, minute or scores backwards; the rest of it is written.
   */
  it("never lets an older list answer undo the live tick's state", async () => {
    const store = (jobs as unknown as { store: IngestStore }).store;
    const target = {
      competitionId,
      competitionExternalId: '39',
      seasonId: SEASON,
      seasonLabel: SEASON_LABEL,
      seasonStart: '2023-08-11',
      seasonEnd: '2024-05-19',
    };
    const kickoff = new Date(Date.now() - 30 * 60 * 1000).toISOString();
    const none = {
      current: null,
      halfTime: null,
      fullTime: null,
      extraTime: null,
      penalties: null,
      aggregate: null,
    };
    const answer = (
      status: string,
      minute: number | null,
      current: { home: number; away: number } | null,
      round = 'Regular Season - 1',
    ) =>
      ({
        externalId: 't2018-race',
        competition: { externalId: 'not-39', name: 'Premier League' },
        season: { label: SEASON_LABEL },
        stage: null,
        round,
        kickoffAt: kickoff,
        status,
        minute,
        home: { externalId: '44', name: 'Burnley' },
        away: { externalId: '50', name: 'Manchester City' },
        venue: null,
        referee: null,
        scores: { ...none, current },
      }) as unknown as Parameters<IngestStore['saveFixture']>[2];
    const state = async (id: string) => {
      const { rows } = await pool.query<{ status: string; minute: number | null; round: string }>(
        `SELECT status, minute, round FROM fixture WHERE id = $1`,
        [id],
      );
      const { rows: scores } = await pool.query<{ home: number; away: number }>(
        `SELECT home, away FROM fixture_score WHERE fixture_id = $1 AND kind = 'current'`,
        [id],
      );
      return { ...rows[0], current: scores[0] ?? null };
    };

    const created = await store.saveFixture(
      'api_football',
      target,
      answer('scheduled', null, null),
      'fixtures',
    );
    const id = created.fixtureId ?? '';
    expect(id).not.toBe('');
    try {
      // The live tick: kicked off, then a goal.
      await store.saveFixture(
        'api_football',
        target,
        answer('live', 12, { home: 1, away: 0 }),
        'live',
      );
      // The fixtures job's list, fetched before the kick-off, written after it.
      await store.saveFixture(
        'api_football',
        target,
        answer('scheduled', null, null, 'Regular Season - 2'),
        'fixtures',
      );
      expect(await state(id)).toEqual({
        status: 'live',
        minute: 12,
        round: 'Regular Season - 2',
        current: { home: 1, away: 0 },
      });
      // Fetched before the goal.
      await store.saveFixture(
        'api_football',
        target,
        answer('live', 10, { home: 0, away: 0 }),
        'fixtures',
      );
      expect(await state(id)).toMatchObject({ minute: 12, current: { home: 1, away: 0 } });

      // The live tick's full-time, then an older in-play answer.
      await store.saveFixture(
        'api_football',
        target,
        answer('finished', null, { home: 2, away: 1 }),
        'live',
      );
      await store.saveFixture(
        'api_football',
        target,
        answer('live', 88, { home: 1, away: 1 }),
        'fixtures',
      );
      expect(await state(id)).toMatchObject({ status: 'finished', current: { home: 2, away: 1 } });

      // Moving on to an end, or correcting a finished score, still goes through.
      await store.saveFixture(
        'api_football',
        target,
        answer('finished', null, { home: 2, away: 2 }),
        'fixtures',
      );
      expect(await state(id)).toMatchObject({ status: 'finished', current: { home: 2, away: 2 } });
    } finally {
      await pool.query(
        `DELETE FROM provider_mapping
          WHERE provider = 'api_football' AND entity_type = 'fixture' AND internal_id = $1`,
        [id],
      );
      await pool.query(`DELETE FROM fixture WHERE id = $1`, [id]);
    }
  });

  /**
   * A past season loaded for the model (T-512) starts before the polled
   * season, so a backlog bounded by the polled season's start never reached
   * it: 7,164 finished matches on production had no line-up (T-536).
   */
  it('reaches a finished match of any season when the backlog has no start', async () => {
    // The backlog query resolves nothing.
    const unused: RefResolver = {
      resolve: () => Promise.reject(new Error('not used')),
      link: () => Promise.reject(new Error('not used')),
    };
    const store = new IngestStore(pool, unused);
    const { rows } = await pool.query<{ id: string }>(
      `SELECT id FROM fixture WHERE season_id = $1`,
      [SEASON],
    );
    const fixtureId = rows[0]?.id ?? '';
    await pool.query(`DELETE FROM fixture_detail_fetch WHERE fixture_id = $1`, [fixtureId]);
    try {
      const owed = async (fromIso: string | null) =>
        (await store.detailBacklog('api_football', competitionId, fromIso, '2030-01-01', 50)).map(
          (r) => r.fixtureId,
        );

      // Bounded by a later season's start, as the polled season bounded it.
      expect(await owed('2024-08-16')).not.toContain(fixtureId);
      expect(await owed(null)).toContain(fixtureId);
    } finally {
      await store.markDetailFetched('api_football', fixtureId);
    }
  });

  /**
   * T-1823 (D-417): a match asked once after the whistle was never asked
   * again, so a cup's line-ups the provider added days later stayed missing
   * until something cleared the mark. A finished match still missing a side's
   * line-up is owed a re-ask once its last ask is old enough; one with both
   * sides' line-ups never is.
   */
  it('owes a re-ask for a finished match still missing a line-up, once its last ask is old', async () => {
    const unused: RefResolver = {
      resolve: () => Promise.reject(new Error('not used')),
      link: () => Promise.reject(new Error('not used')),
    };
    const store = new IngestStore(pool, unused);
    const recorded = (
      await pool.query<{ id: string }>(`SELECT id FROM fixture WHERE season_id = $1`, [SEASON])
    ).rows[0]?.id;
    const bare = randomUUID();
    const externalId = `t1823-${bare.slice(0, 8)}`;
    await pool.query(
      `INSERT INTO fixture (id, season_id, stage_id, kickoff_at, status)
       VALUES ($1, $2, $3, '2023-08-12T14:00:00Z', 'finished')`,
      [bare, SEASON, STAGE],
    );
    await pool.query(
      `INSERT INTO fixture_participant (fixture_id, team_id, side)
       VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
      [bare, BURNLEY, CITY],
    );
    await pool.query(
      `INSERT INTO provider_mapping (provider, entity_type, external_id, internal_id)
       VALUES ('api_football', 'fixture', $1, $2)`,
      [externalId, bare],
    );
    await pool.query(
      `INSERT INTO fixture_detail_fetch (fixture_id, provider, fetched_at)
       VALUES ($1, 'api_football', '2023-08-12T16:30:00Z')`,
      [bare],
    );
    try {
      const owed = async (askedBefore: string) =>
        (
          await store.lineupsOwed(
            'api_football',
            [competitionId],
            '2023-08-01T00:00:00Z',
            '2023-09-01T00:00:00Z',
            askedBefore,
            50,
          )
        ).map((r) => r.fixtureId);

      // Asked at 16:30: not owed before six hours have passed, owed after.
      expect(await owed('2023-08-12T16:00:00Z')).not.toContain(bare);
      const late = await owed('2023-08-12T22:30:01Z');
      expect(late).toContain(bare);
      // The recorded match carries both sides' line-ups: never owed.
      expect(late).not.toContain(recorded);
      // Outside the window of kick-offs: not owed.
      expect(
        (
          await store.lineupsOwed(
            'api_football',
            [competitionId],
            '2023-08-13T00:00:00Z',
            '2023-09-01T00:00:00Z',
            '2100-01-01T00:00:00Z',
            50,
          )
        ).map((r) => r.fixtureId),
      ).not.toContain(bare);
    } finally {
      await pool.query(
        `DELETE FROM provider_mapping WHERE provider = 'api_football' AND external_id = $1`,
        [externalId],
      );
      await pool.query(`DELETE FROM fixture WHERE id = $1`, [bare]);
    }
  });

  /**
   * T-913: an administrator asked the feed again about a match already
   * detailed. The post-match job carries the queue within its share, through
   * the same writer, and records whether the answer changed anything.
   */
  it('carries a queued re-ask of a match it already detailed, once, and records the outcome', async () => {
    const { rows } = await pool.query<{ id: string }>(
      `SELECT id FROM fixture WHERE season_id = $1`,
      [SEASON],
    );
    const fixtureId = rows[0]?.id;
    const weeksLater = new Date('2023-09-01T12:00:00Z');
    expect((await jobs.postMatch(weeksLater)).itemsSeen, 'nothing owed before the ask').toBe(0);

    await pool.query(
      `INSERT INTO fixture_refetch_request (fixture_id, reason) VALUES ($1, 'goals disagree')`,
      [fixtureId],
    );
    const asked = await jobs.postMatch(weeksLater);
    expect(asked.itemsSeen).toBe(1);
    expect(asked.itemsWritten).toBe(0);
    const { rows: request } = await pool.query<{ fetched: boolean; changed: boolean | null }>(
      `SELECT fetched_at IS NOT NULL AS fetched, changed FROM fixture_refetch_request
        WHERE fixture_id = $1`,
      [fixtureId],
    );
    expect(request).toEqual([{ fetched: true, changed: false }]);
    // Carried: not asked again.
    expect((await jobs.postMatch(weeksLater)).itemsSeen).toBe(0);
  });

  it('records a coverage state for every module, computed from what arrived (T-027)', async () => {
    const { rows } = await pool.query<{ module: string; state: string; provider: string | null }>(
      `SELECT module, state, provider FROM coverage_profile WHERE season_id = $1 ORDER BY module`,
      [SEASON],
    );
    // Every module the contract names has a row: a module with no row is
    // unknown coverage, and unknown is what rule 3 will not have.
    expect(rows.map((r) => r.module)).toEqual([
      'advanced_statistics',
      'availability',
      'incidents',
      'lineups',
      'scores',
      'standings',
      'statistics',
    ]);

    const state = new Map(rows.map((r) => [r.module, r.state]));
    // One finished fixture, and the post-match job filled it, so the modules it
    // covers are complete for this season.
    expect(state.get('scores')).toBe('available');
    expect(state.get('incidents')).toBe('available');
    expect(state.get('lineups')).toBe('available');
    expect(state.get('statistics')).toBe('available');
    expect(state.get('standings')).toBe('available');
    // Nothing supplies where to watch, and the profile says so rather than
    // leaving an empty module to look populated.
    expect(state.get('availability')).toBe('not_supplied');

    // Supplied data names where it came from; an absence names nobody.
    const byModule = new Map(rows.map((r) => [r.module, r.provider]));
    expect(byModule.get('scores')).toBe('api_football');
    expect(byModule.get('availability')).toBeNull();

    const notes = await pool.query<{ note: string }>(
      `SELECT note FROM coverage_profile WHERE season_id = $1 AND module = 'scores'`,
      [SEASON],
    );
    expect(notes.rows[0]?.note).toContain('fixtures');

    // Freshness comes from the rows themselves, not from a job's clock, so a
    // poll that found nothing cannot make a match look fresh.
    const freshness = await coverage.freshness(SEASON);
    expect(freshness.scores).toBeTypeOf('string');
    expect(freshness.lineups).toBeTypeOf('string');
    expect(freshness.standings).toBe(freshness.scores);
    expect(freshness.availability).toBeUndefined();

    // And recomputing changes nothing, like every other writer here.
    expect((await coverage.recompute(SEASON)).changed).toBe(0);
  });

  it('counts a league’s stage-less matches toward its table, as the table does', async () => {
    // No deployment creates a domestic league's stage: its matches arrive with
    // none, and its table counts them because the competition is a league.
    // The coverage said the opposite until 2026-09-26.
    await pool.query(`UPDATE fixture SET stage_id = NULL WHERE season_id = $1`, [SEASON]);
    try {
      await coverage.recompute(SEASON);
      const { rows } = await pool.query<{ state: string }>(
        `SELECT state FROM coverage_profile WHERE season_id = $1 AND module = 'standings'`,
        [SEASON],
      );
      expect(rows[0]?.state).toBe('available');
    } finally {
      await pool.query(`UPDATE fixture SET stage_id = $2 WHERE season_id = $1`, [SEASON, STAGE]);
      await coverage.recompute(SEASON);
    }
  });

  it('counts a group stage’s matches toward the table once they carry a group (T-1336)', async () => {
    // A group stage's finished match owes its group's table only when it names
    // its group: the group tables count exactly those, and a match in no
    // group is in no table.
    const standings = async (): Promise<string | undefined> => {
      await coverage.recompute(SEASON);
      const { rows } = await pool.query<{ state: string }>(
        `SELECT state FROM coverage_profile WHERE season_id = $1 AND module = 'standings'`,
        [SEASON],
      );
      return rows[0]?.state;
    };
    await pool.query(`UPDATE stage SET kind = 'group' WHERE id = $1`, [STAGE]);
    try {
      expect(await standings()).toBe('not_supplied');
      await pool.query(`UPDATE fixture SET group_name = 'A' WHERE season_id = $1`, [SEASON]);
      expect(await standings()).toBe('available');
    } finally {
      await pool.query(`UPDATE fixture SET group_name = NULL WHERE season_id = $1`, [SEASON]);
      await pool.query(`UPDATE stage SET kind = 'league' WHERE id = $1`, [STAGE]);
      await coverage.recompute(SEASON);
    }
  });

  it('asks about live matches by id, so a match nobody follows costs nothing', async () => {
    // The recording is "everything live right now" on the day it was made, and
    // none of those matches is ours; the adapter filters to the ids we asked for.
    const report = await jobs.live(AFTER_KICKOFF);
    expect(report.itemsSeen).toBe(0);
    expect(report.itemsWritten).toBe(0);
  });

  /**
   * T-1782 (D-382). The live list carries no statistics, so the live job asks
   * a match the list says is in play for its detail, at most once every
   * `LIVE_DETAIL_MINUTES`. The list here is the recorded Burnley v City
   * answer marked live, at 1-4 in the 60th minute; the detail is its
   * recording (finished, 0-3).
   */
  describe('the statistics of the matches in play (T-1782)', () => {
    type Adapter = NonNullable<ReturnType<IngestionSources['forJob']>>['adapter'];
    interface Stub {
      /** Each detail ask: the provider id and its budget tier. */
      details: { id: string; tier: string }[];
      listTier: string[];
      /** The order of the calls the tick made: `detail` and `dispatch`. */
      calls: string[];
      restore: () => void;
    }

    /**
     * The live list answers `externalIds` as in play, carrying an empty
     * incident list unless `listIncidents` is false (then none at all); each
     * detail is the recording, without its statistics when `detailStats` is false.
     */
    function stubLive(
      externalIds: string[],
      { listIncidents = true, detailStats = true } = {},
    ): Stub {
      const forJob = sources.forJob;
      const stub: Stub = { details: [], listTier: [], calls: [], restore: () => {} };
      const dispatch = vi.spyOn(alerts, 'dispatch').mockImplementation(async () => {
        stub.calls.push('dispatch');
      });
      sources.forJob = (job) => {
        const source = forJob.call(sources, job);
        if (source === null) return null;
        const adapter = Object.create(source.adapter) as Adapter;
        adapter.getLive = async () => {
          stub.listTier.push(currentBudgetTier());
          const recorded = await source.adapter.getFixtureDetail('1035037');
          if (!recorded.ok) return recorded;
          const live = {
            ...recorded.data.fixture,
            status: 'live' as const,
            minute: 60,
            scores: {
              ...recorded.data.fixture.scores,
              current: { home: 1, away: 4 },
              fullTime: null,
            },
          };
          return {
            ok: true,
            data: externalIds.map((externalId) => ({
              ...live,
              externalId,
              halfTimeBreak: false,
              ...(listIncidents ? { incidents: [] } : {}),
            })),
            requests: 1,
            fetchedAt: recorded.fetchedAt,
          };
        };
        adapter.getFixtureDetail = async (id: string) => {
          stub.calls.push('detail');
          stub.details.push({ id, tier: currentBudgetTier() });
          const recorded = await source.adapter.getFixtureDetail('1035037');
          return detailStats || !recorded.ok
            ? recorded
            : { ...recorded, data: { ...recorded.data, statistics: [] } };
        };
        return { ...source, adapter };
      };
      stub.restore = () => {
        sources.forJob = forJob;
        dispatch.mockRestore();
      };
      return stub;
    }

    const tick = (minutes: number) =>
      jobs.live(new Date(AFTER_KICKOFF.getTime() + minutes * 60_000));

    async function burnleyCity(): Promise<string> {
      const { rows } = await pool.query<{ id: string }>(
        `SELECT f.id FROM fixture f
           JOIN provider_mapping pm
             ON pm.internal_id = f.id AND pm.provider = 'api_football' AND pm.entity_type = 'fixture'
          WHERE f.season_id = $1 AND pm.external_id = '1035037'`,
        [SEASON],
      );
      const id = rows[0]?.id ?? '';
      expect(id).not.toBe('');
      return id;
    }

    /** `n` more matches of the same pairing in play, mapped to `91782nn`; removed by `drop`. */
    async function inPlayMatches(
      n: number,
      from = 0,
    ): Promise<{ ids: string[]; drop: () => Promise<void> }> {
      const ids: string[] = [];
      const fixtures: string[] = [];
      for (let i = from; i < from + n; i += 1) {
        const fixtureId = randomUUID();
        const externalId = `91782${String(i).padStart(2, '0')}`;
        await pool.query(
          `INSERT INTO fixture (id, season_id, stage_id, round, kickoff_at, status, minute)
           VALUES ($1, $2, $3, 'Regular Season - 1', $4, 'live', 60)`,
          [fixtureId, SEASON, STAGE, KICKOFF],
        );
        await pool.query(
          `INSERT INTO fixture_participant (fixture_id, team_id, side)
           VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
          [fixtureId, BURNLEY, CITY],
        );
        await pool.query(
          `INSERT INTO provider_mapping (provider, entity_type, external_id, internal_id)
           VALUES ('api_football', 'fixture', $1, $2)`,
          [externalId, fixtureId],
        );
        ids.push(externalId);
        fixtures.push(fixtureId);
      }
      return {
        ids,
        drop: async () => {
          await pool.query(
            `DELETE FROM provider_mapping
              WHERE provider = 'api_football' AND internal_id = ANY($1::uuid[])`,
            [fixtures],
          );
          await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [fixtures]);
        },
      };
    }

    it('asks a match in play every few minutes on the standard tier, and leaves its score, clock and state to the list', async () => {
      const fixtureId = await burnleyCity();
      await pool.query(`UPDATE fixture SET status = 'live', minute = 60 WHERE id = $1`, [
        fixtureId,
      ]);
      await pool.query(
        `DELETE FROM fixture_stat WHERE participant_id IN
           (SELECT id FROM fixture_participant WHERE fixture_id = $1)`,
        [fixtureId],
      );
      const statRows = (): Promise<number> =>
        count(
          `SELECT count(*) AS n FROM fixture_stat s
             JOIN fixture_participant p ON p.id = s.participant_id WHERE p.fixture_id = $1`,
          [fixtureId],
        );
      const held = async () =>
        (
          await pool.query<{ status: string; minute: number | null; home: number; away: number }>(
            `SELECT f.status, f.minute, sc.home, sc.away FROM fixture f
               JOIN fixture_score sc ON sc.fixture_id = f.id AND sc.kind = 'current'
              WHERE f.id = $1`,
            [fixtureId],
          )
        ).rows[0];
      const stub = stubLive(['1035037']);
      try {
        const first = await tick(0);
        expect(stub.details.map((d) => d.id)).toEqual(['1035037']);
        // The detail on its own tier, the list on the live job's.
        expect(stub.details[0]?.tier).toBe('standard');
        expect(stub.listTier).toEqual(['critical']);
        // The list's match and the detail asked about it.
        expect(first.itemsSeen).toBe(2);
        expect(await statRows()).toBeGreaterThan(0);
        // The detail says finished at 0-3; the list said live, 60th minute, 1-4.
        expect(await held()).toEqual({ status: 'live', minute: 60, home: 1, away: 4 });

        // A minute on: the list is read, the detail is not.
        await tick(1);
        expect(stub.details).toHaveLength(1);

        // Three minutes after the first ask it is asked again.
        await tick(3);
        expect(stub.details.map((d) => d.id)).toEqual(['1035037', '1035037']);
      } finally {
        stub.restore();
        await pool.query(`UPDATE fixture SET status = 'finished', minute = NULL WHERE id = $1`, [
          fixtureId,
        ]);
      }
    });

    it('sends the list’s alerts before the first ask and each ask’s right after it, at most 15 a tick', async () => {
      const more = await inPlayMatches(16);
      const stub = stubLive(more.ids);
      try {
        await tick(10);
        expect(stub.details).toHaveLength(15);
        // dispatch (the list's), then detail, dispatch, detail, dispatch ...
        expect(stub.calls[0]).toBe('dispatch');
        expect(stub.calls.slice(1, 31)).toEqual(
          Array.from({ length: 15 }, () => ['detail', 'dispatch']).flat(),
        );
        // The one left over is first on the next tick, and the rest are not due.
        const left = more.ids.filter((id) => !stub.details.some((d) => d.id === id));
        expect(left).toHaveLength(1);
        stub.details.length = 0;
        await tick(11);
        expect(stub.details.map((d) => d.id)).toEqual(left);
      } finally {
        stub.restore();
        await more.drop();
      }
    });

    /** R3: the incidents of a match in play are the list's whenever it carries any. */
    it('writes a match in play’s incidents from its detail only when the list carries none', async () => {
      const more = await inPlayMatches(1, 20);
      const [match] = more.ids as [string];
      const incidents = () =>
        count(
          `SELECT count(*) AS n FROM incident i
             JOIN provider_mapping pm
               ON pm.internal_id = i.fixture_id AND pm.provider = 'api_football'
              AND pm.entity_type = 'fixture'
            WHERE pm.external_id = $1`,
          [match],
        );
      let stub = stubLive([match]);
      try {
        // The list carries an (empty) incident list: the detail's are not written.
        await tick(40);
        expect(stub.details.map((d) => d.id)).toEqual([match]);
        expect(await incidents()).toBe(0);
        stub.restore();
        // Three minutes on, the list carries none: the detail's are.
        stub = stubLive([match], { listIncidents: false });
        await tick(43);
        expect(stub.details.map((d) => d.id)).toEqual([match]);
        expect(await incidents()).toBeGreaterThan(0);
      } finally {
        stub.restore();
        await more.drop();
      }
    });

    /**
     * R1 and R2: an ask in play moves the statistics' time only when its
     * answer carried statistics, and never marks the after-the-whistle detail
     * asked, so a match whose ask at full time failed is still owed it.
     */
    it('moves the stats time only for an answer with statistics, and leaves the match owed its detail', async () => {
      const more = await inPlayMatches(1, 30);
      const [match] = more.ids as [string];
      const { rows } = await pool.query<{ internal_id: string }>(
        `SELECT internal_id FROM provider_mapping
          WHERE provider = 'api_football' AND entity_type = 'fixture' AND external_id = $1`,
        [match],
      );
      const fixtureId = rows[0]?.internal_id;
      const checkedAt = async (table = 'fixture_stat_check') =>
        (
          await pool.query<{ checked_at: Date }>(
            `SELECT checked_at FROM ${table} WHERE fixture_id = $1`,
            [fixtureId],
          )
        ).rows[0]?.checked_at.toISOString() ?? null;
      const fetched = () =>
        count(`SELECT count(*) AS n FROM fixture_detail_fetch WHERE fixture_id = $1`, [fixtureId]);
      let stub = stubLive([match]);
      try {
        await tick(50);
        const first = await checkedAt();
        expect(first).not.toBeNull();
        // The players' own list carries its own time (T-2094).
        const players = await checkedAt('fixture_player_stat_check');
        expect(players).not.toBeNull();
        expect(await fetched()).toBe(0);
        stub.restore();

        // Three minutes on, the answer has no statistics: the time stays.
        stub = stubLive([match], { detailStats: false });
        await new Promise((resolve) => setTimeout(resolve, 20));
        await tick(53);
        expect(stub.details).toHaveLength(1);
        expect(await checkedAt()).toBe(first);
        // The players' list was in that answer, and only its time moved.
        expect(Date.parse((await checkedAt('fixture_player_stat_check'))!)).toBeGreaterThan(
          Date.parse(players!),
        );
        stub.restore();

        // At full time, its after-the-whistle ask never made, the backlog owes it.
        stub = stubLive([]);
        await pool.query(`UPDATE fixture SET status = 'finished', minute = NULL WHERE id = $1`, [
          fixtureId,
        ]);
        await jobs.postMatch(new Date(AFTER_KICKOFF.getTime() + 2 * 24 * 60 * 60_000));
        expect(stub.details.map((d) => d.id)).toContain(match);
        expect(await fetched()).toBe(1);
      } finally {
        stub.restore();
        await more.drop();
      }
    });

    it('asks nothing past the standard tier’s share of the day, and does not call the run partial for it', async () => {
      const more = await inPlayMatches(2);
      const stub = stubLive(more.ids);
      const budget = sources.dailyBudget;
      sources.dailyBudget = 100;
      const run = randomUUID();
      // 95 requests today: the standard tier stops at 90 of 100.
      await pool.query(
        `INSERT INTO ingest_run (id, provider, job, status, started_at, finished_at, requests)
         VALUES ($1, 'api_football', 'fixtures', 'succeeded', now(), now(), 95)`,
        [run],
      );
      try {
        const report = await tick(30);
        expect(stub.details).toEqual([]);
        // The list was still read and written.
        expect(stub.listTier).toEqual(['critical']);
        expect(report.itemsSeen).toBe(2);
        expect(report.partial).toBeUndefined();
      } finally {
        sources.dailyBudget = budget;
        stub.restore();
        await pool.query(`DELETE FROM ingest_run WHERE id = $1`, [run]);
        await more.drop();
      }
    });

    it('leaves a match in play to the live job while it asks, and asks it as before when off', async () => {
      const fixtureId = await burnleyCity();
      const forJob = sources.forJob;
      const asked: string[] = [];
      sources.forJob = (job) => {
        const source = forJob.call(sources, job);
        if (source === null) return null;
        const adapter = Object.create(source.adapter) as Adapter;
        adapter.getFixtureDetail = (id: string) => {
          asked.push(id);
          return source.adapter.getFixtureDetail(id);
        };
        return { ...source, adapter };
      };
      const switchable = jobs as unknown as { liveDetailMinutes: number };
      const minutes = switchable.liveDetailMinutes;
      try {
        await pool.query(`UPDATE fixture SET status = 'live', minute = 60 WHERE id = $1`, [
          fixtureId,
        ]);
        await jobs.postMatch(AFTER_KICKOFF);
        expect(asked).not.toContain('1035037');

        switchable.liveDetailMinutes = 0;
        await pool.query(`UPDATE fixture SET status = 'live', minute = 60 WHERE id = $1`, [
          fixtureId,
        ]);
        await jobs.postMatch(AFTER_KICKOFF);
        expect(asked).toContain('1035037');
      } finally {
        switchable.liveDetailMinutes = minutes;
        sources.forJob = forJob;
        await pool.query(`UPDATE fixture SET status = 'finished', minute = NULL WHERE id = $1`, [
          fixtureId,
        ]);
      }
    });
  });

  it('reads the provider table as a check on ours and names what is behind', async () => {
    const report = await jobs.run('standings');
    expect(report.itemsWritten).toBe(0);
    expect(report.itemsSeen).toBeGreaterThan(0);
    // We hold one match of a 38-match season, so every count disagrees, and the
    // two clubs we have identified are the ones it can say it about by name.
    // Teams nobody has mapped are counted rather than dropped — the same gap
    // from the other end. A silent gap is what this job exists to prevent.
    expect(report.partial).toContain('Manchester City: provider 38 played');
    expect(report.partial).toContain("teams in the provider's table have no mapping");
  });

  it('records every run in ingest_run, so a failure is visible without SSH', async () => {
    const { rows } = await pool.query<{ job: string; status: string }>(
      `SELECT job, status FROM ingest_run WHERE provider = 'api_football' ORDER BY started_at`,
    );
    const byJob = new Set(rows.map((r) => r.job));
    expect([...byJob].sort()).toEqual(['fixtures', 'live', 'post_match', 'standings']);
    expect(rows.every((r) => r.status !== 'running')).toBe(true);
  });

  /**
   * T-103. Before kick-off the line-ups job also asks who will miss the next
   * three days' matches. The match is set back to scheduled for the length of
   * this test, since the post-match job above has already finished it.
   */
  it('asks who will miss a match before it starts, and keeps the provider’s reason and time', async () => {
    const { rows } = await pool.query<{ id: string }>(
      `SELECT id FROM fixture WHERE season_id = $1`,
      [SEASON],
    );
    const fixtureId = rows[0]?.id;
    const beforeKickoff = new Date('2023-08-11T18:45:00Z');
    await pool.query(`UPDATE fixture SET status = 'scheduled' WHERE id = $1`, [fixtureId]);
    try {
      await jobs.lineups(beforeKickoff);
      const absent = () =>
        pool.query<{ status: string; kind: string; reason: string; team_id: string; at: Date }>(
          `SELECT a.status, a.kind, a.reason, p.team_id, a.reported_at AS at
             FROM fixture_absence a JOIN fixture_participant p ON p.id = a.participant_id
            WHERE a.fixture_id = $1 AND a.person_id = $2`,
          [fixtureId, OBAFEMI],
        );
      const first = await absent();
      expect(first.rows).toMatchObject([
        { status: 'out', kind: 'injury', reason: 'Thigh Injury', team_id: BURNLEY },
      ]);
      expect(
        await count(
          `SELECT count(*)::text AS n FROM fixture_availability_fetch WHERE fixture_id = $1`,
          [fixtureId],
        ),
      ).toBe(1);

      // Not asked again until the answer is three hours old, and nothing moves.
      await jobs.lineups(beforeKickoff);
      const second = await absent();
      expect(second.rows[0]?.at).toEqual(first.rows[0]?.at);
    } finally {
      await pool.query(`UPDATE fixture SET status = 'finished' WHERE id = $1`, [fixtureId]);
    }
  });

  /**
   * T-1364. A season the provider says it has no absences for is not asked
   * about them: its empty answer would read as "nobody is missing". The
   * replay source cannot say what it covers, so the answer is stored the way
   * the job stores it, and a failed ask afterwards keeps it.
   */
  it('does not ask who will miss a match of a season the provider has no absences for', async () => {
    const { rows } = await pool.query<{ id: string }>(
      `SELECT id FROM fixture WHERE season_id = $1`,
      [SEASON],
    );
    const fixtureId = rows[0]?.id;
    const beforeKickoff = new Date('2023-08-11T18:45:00Z');
    const unused: RefResolver = {
      resolve: () => Promise.reject(new Error('not used')),
      link: () => Promise.reject(new Error('not used')),
    };
    const store = new IngestStore(pool, unused);
    await pool.query(`UPDATE fixture SET status = 'scheduled' WHERE id = $1`, [fixtureId]);
    await pool.query(`DELETE FROM fixture_availability_fetch WHERE fixture_id = $1`, [fixtureId]);
    try {
      await store.saveSeasonFeedCoverage('api_football', SEASON, false, '2023-08-11T18:00:00Z');
      // A later ask that got no answer moves only the time asked.
      await store.saveSeasonFeedCoverage('api_football', SEASON, null, '2023-08-11T18:30:00Z');
      expect(await store.seasonFeedCoverage('api_football', SEASON)).toEqual({
        absences: false,
        askedAt: '2023-08-11T18:30:00.000Z',
        answeredAt: '2023-08-11T18:00:00.000Z',
      });

      await jobs.lineups(beforeKickoff);
      expect(
        await count(
          `SELECT count(*)::text AS n FROM fixture_availability_fetch WHERE fixture_id = $1`,
          [fixtureId],
        ),
      ).toBe(0);
    } finally {
      await pool.query(`DELETE FROM season_feed_coverage WHERE season_id = $1`, [SEASON]);
      await pool.query(`UPDATE fixture SET status = 'finished' WHERE id = $1`, [fixtureId]);
    }
  });

  /**
   * T-1625. A match already playing whose line-ups are stored is not asked
   * for them again: on a busy evening those asks took every place and a match
   * about to start was never asked. Its own match, with both sides' line-ups
   * stored, since the recorded one resolves only one side's players.
   */
  it('does not ask again for the stored line-ups of a match already playing', async () => {
    const fixtureId = randomUUID();
    const externalId = '9016250';
    const kickoff = new Date('2024-02-03T15:00:00Z').getTime();
    await pool.query(
      `INSERT INTO fixture (id, season_id, stage_id, round, kickoff_at, status)
       VALUES ($1, $2, $3, 'Regular Season - 23', $4, 'live')`,
      [fixtureId, SEASON, STAGE, new Date(kickoff).toISOString()],
    );
    const { rows: sides } = await pool.query<{ id: string; side: string }>(
      `INSERT INTO fixture_participant (fixture_id, team_id, side)
       VALUES ($1, $2, 'home'), ($1, $3, 'away') RETURNING id, side`,
      [fixtureId, CITY, BURNLEY],
    );
    for (const side of sides) {
      await pool.query(
        `INSERT INTO lineup (participant_id, person_id, role) VALUES ($1, $2, 'starter')`,
        [side.id, side.side === 'home' ? HAALAND : OBAFEMI],
      );
    }
    await pool.query(
      `INSERT INTO provider_mapping (provider, entity_type, external_id, internal_id)
       VALUES ('api_football', 'fixture', $1, $2)`,
      [externalId, fixtureId],
    );
    const forJob = sources.forJob;
    const asked: string[] = [];
    sources.forJob = (job) => {
      const source = forJob.call(sources, job);
      if (source === null) return null;
      const adapter = Object.create(source.adapter) as typeof source.adapter;
      adapter.getLineup = (id: string) => {
        asked.push(id);
        return source.adapter.getLineup(id);
      };
      return { ...source, adapter };
    };
    try {
      await jobs.lineups(new Date(kickoff + 20 * 60_000));
      expect(asked).not.toContain(externalId);

      // Before kick-off it is asked again, for a late change.
      await pool.query(`UPDATE fixture SET status = 'scheduled' WHERE id = $1`, [fixtureId]);
      await jobs.lineups(new Date(kickoff - 10 * 60_000));
      expect(asked.filter((id) => id === externalId)).toHaveLength(1);
    } finally {
      sources.forJob = forJob;
      await pool.query(
        `DELETE FROM provider_mapping WHERE provider = 'api_football' AND internal_id = $1`,
        [fixtureId],
      );
      await pool.query(`DELETE FROM fixture WHERE id = $1`, [fixtureId]);
    }
  });

  /**
   * T-1376. Twenty minutes before kick-off the provider answers with the
   * fixture and no line-up yet. The replay is the committed recordings plus
   * that answer, which is the recorded line-up answer with its line-ups taken
   * out, for a fixture no recording names (recordings are never hand-written).
   * It is the provider's answer: the run succeeds and counts the match as
   * waiting, nothing is written, and the next run asks again.
   */
  it('counts a line-up not announced yet as waiting, and does not call the run partial', async () => {
    const fixtureId = randomUUID();
    const externalId = '9013760';
    const kickoff = '2024-01-31T19:30:00Z';
    const beforeKickoff = new Date('2024-01-31T19:10:00Z');
    const scenarios = loadScenarios(recordingsDir('api_football'));
    const recorded = scenarios.find((s) => s.name === 'lineup-burnley-man-city')?.requests[0];
    const body = structuredClone(recorded?.body) as { response: { lineups: unknown[] }[] };
    for (const element of body.response) element.lineups = [];
    const transport = new ReplayTransport(
      [
        ...scenarios.flatMap((s) => s.requests),
        {
          method: 'GET',
          url: `https://v3.football.api-sports.io/fixtures?id=${externalId}`,
          status: 200,
          body,
        },
      ],
      scenarios.map((s) => s.recordedAt).sort()[0] ?? '',
    );
    const adapter = createApiFootballAdapter(transport, { apiKey: null });
    const forJob = sources.forJob;
    const unused: RefResolver = {
      resolve: () => Promise.reject(new Error('not used')),
      link: () => Promise.reject(new Error('not used')),
    };
    const store = new IngestStore(pool, unused);
    await pool.query(
      `INSERT INTO fixture (id, season_id, stage_id, round, kickoff_at, status)
       VALUES ($1, $2, $3, 'Regular Season - 22', $4, 'scheduled')`,
      [fixtureId, SEASON, STAGE, kickoff],
    );
    await pool.query(
      `INSERT INTO fixture_participant (fixture_id, team_id, side)
       VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
      [fixtureId, CITY, BURNLEY],
    );
    await pool.query(
      `INSERT INTO provider_mapping (provider, entity_type, external_id, internal_id)
       VALUES ('api_football', 'fixture', $1, $2)`,
      [externalId, fixtureId],
    );
    sources.forJob = () => ({ provider: 'api_football', adapter });
    try {
      // Absences are T-103's question, not this one's: the season says it has none.
      await store.saveSeasonFeedCoverage('api_football', SEASON, false, '2024-01-31T19:00:00Z');

      const report = await jobs.lineups(beforeKickoff);
      expect(report.partial).toBeUndefined();
      expect(report.waiting).toBe(1);
      expect(report.itemsSeen).toBe(0);
      const { rows } = await pool.query<{ status: string; error: string | null }>(
        `SELECT status, error FROM ingest_run
          WHERE provider = 'api_football' AND job = 'lineups'
          ORDER BY started_at DESC LIMIT 1`,
      );
      expect(rows[0]).toEqual({ status: 'succeeded', error: null });
      expect(
        await count(
          `SELECT count(*)::text AS n FROM lineup l
             JOIN fixture_participant p ON p.id = l.participant_id
            WHERE p.fixture_id = $1`,
          [fixtureId],
        ),
      ).toBe(0);

      // Asked again on the next run, and still an answer.
      expect((await jobs.lineups(beforeKickoff)).waiting).toBe(1);
      expect(transport.served).toContain(
        `GET https://v3.football.api-sports.io/fixtures?id=${externalId}`,
      );

      // T-1625: asked from 75 minutes before kick-off, and not before.
      expect((await jobs.lineups(new Date('2024-01-31T18:20:00Z'))).waiting).toBe(1);
      expect((await jobs.lineups(new Date('2024-01-31T18:10:00Z'))).waiting).toBe(0);
    } finally {
      sources.forJob = forJob;
      await pool.query(`DELETE FROM season_feed_coverage WHERE season_id = $1`, [SEASON]);
      await pool.query(
        `DELETE FROM provider_mapping WHERE provider = 'api_football' AND internal_id = $1`,
        [fixtureId],
      );
      await pool.query(`DELETE FROM fixture WHERE id = $1`, [fixtureId]);
    }
  });
});
