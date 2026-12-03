import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
// @ts-expect-error -- a plain script, deliberately not part of the TypeScript build.
import * as catalog from '../scripts/catalog.mjs';
// @ts-expect-error -- a plain script, deliberately not part of the TypeScript build.
import * as script from '../scripts/club-country.mjs';

type Exceptions = Map<string, { country: string | null; note: string }>;
const parseExceptions = script.parseExceptions as (
  text: string,
) => { exceptions: Exceptions; errors?: undefined } | { errors: string[] };
const planClub = script.planClub as (
  club: { external_ids: string[]; domestic: string[]; international: boolean },
  exceptions: Exceptions,
) => Record<string, unknown>;
const deriveClubCountries = script.deriveClubCountries as (
  client: { query: (text: string, values?: unknown[]) => Promise<{ rows: unknown[] }> },
  options: Record<string, unknown>,
  readText: (file: string) => string,
) => Promise<number>;
const undoClubCountries = script.undoClubCountries as (
  client: { query: (text: string, values?: unknown[]) => Promise<{ rows: unknown[] }> },
  options: Record<string, unknown>,
) => Promise<number>;
const rolledBack = catalog.rolledBack as (
  client: pg.PoolClient,
  run: (dry: pg.PoolClient) => Promise<number>,
) => Promise<number>;
const parseArgs = catalog.parseArgs as (argv: string[]) => Record<string, unknown> & {
  error?: string;
};

/**
 * `catalog.mjs --derive-club-country` (T-2014, D-484): a club with no country
 * takes the one country of the domestic competitions it plays in; the
 * exception list by provider id overrides or holds it; two countries, or
 * international competitions alone, leave it without one; a club with a
 * country is never touched; every write audited; a second run writes nothing.
 */
const exceptionsOf = (text: string): Exceptions => {
  const parsed = parseExceptions(text);
  if (parsed.errors !== undefined) throw new Error(parsed.errors.join('; '));
  return parsed.exceptions;
};

describe('the exception list', () => {
  it('reads ids, trigrams or empty, and notes; skips the header, comments and blank lines', () => {
    const list = exceptionsOf(
      'provider_team_id,country,note\n# a comment\n\n43,wal,Cardiff, in England\n91,,Monaco\n',
    );
    expect(list.get('43')).toEqual({ country: 'WAL', note: 'Cardiff, in England' });
    expect(list.get('91')).toEqual({ country: null, note: 'Monaco' });
    expect(list.size).toBe(2);
  });

  it('refuses a name for an id, a code that is not a trigram, and an id listed twice', () => {
    const parsed = parseExceptions('Cardiff,WAL\n43,Wales\n7,ENG\n7,SCO\n');
    expect(parsed.errors).toEqual([
      'line 1: "Cardiff" is not a provider team id.',
      'line 2: "Wales" is not a FIFA trigram (or empty to leave the club).',
      'line 4: 7 is listed twice.',
    ]);
  });

  it('is the committed file, and it parses', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const text = readFileSync(
      join(__dirname, '..', 'scripts', 'data', 'club-country-exceptions.csv'),
      'utf8',
    );
    const list = exceptionsOf(text);
    expect(list.get('43')?.country).toBe('WAL');
    expect(list.get('1601')?.country).toBe('CAN');
    expect(list.get('660')?.country).toBe('LIE');
    expect(list.get('91')?.country).toBeNull();
  });
});

describe('planClub', () => {
  const none: Exceptions = new Map();
  const club = (domestic: string[], international = false, ids = ['1']) => ({
    external_ids: ids,
    domestic,
    international,
  });

  it('takes the one domestic country, with or without international matches', () => {
    expect(planClub(club(['ENG']), none)).toEqual({
      action: 'set',
      country: 'ENG',
      source: 'domestic_competition',
    });
    expect(planClub(club(['IRN'], true), none)).toMatchObject({ action: 'set', country: 'IRN' });
  });

  it('never guesses: two countries, international only, no match', () => {
    expect(planClub(club(['ENG', 'WAL']), none)).toEqual({ action: 'two_countries' });
    expect(planClub(club([], true), none)).toEqual({ action: 'international_only' });
    expect(planClub(club([]), none)).toEqual({ action: 'no_matches' });
  });

  it('lets the exception list win, by any of the club’s provider ids', () => {
    const list = exceptionsOf('43,WAL,Cardiff\n91,,Monaco\n');
    expect(planClub(club(['ENG'], false, ['7', '43']), list)).toEqual({
      action: 'set',
      country: 'WAL',
      source: 'exception_list',
    });
    expect(planClub(club(['FRA'], false, ['91']), list)).toEqual({
      action: 'held',
      note: 'Monaco',
    });
  });
});

describe('--derive-club-country, parsed', () => {
  it('needs an administrator and a reason; the list defaults to the committed one', () => {
    const ok = parseArgs(['--derive-club-country', '--by', 'a@example.test', '--reason', 'r']);
    expect(ok).toMatchObject({ command: 'derive-club-country', provider: 'api_football' });
    expect(String(ok.file)).toContain('club-country-exceptions.csv');
    expect(parseArgs(['--derive-club-country', '--reason', 'r']).error).toContain('--by');
    expect(parseArgs(['--derive-club-country', '--by', 'a@example.test']).error).toContain(
      '--reason',
    );
    expect(
      parseArgs(['--derive-club-country', '--by', 'a', '--reason', 'r', '--team', '9']).error,
    ).toBe('--derive-club-country does not take --team.');
  });

  it('is refused for a provider the exception list holds no ids for', () => {
    const other = parseArgs([
      '--derive-club-country',
      '--provider',
      'highlightly',
      '--by',
      'a@example.test',
      '--reason',
      'r',
    ]);
    expect(other.error).toContain('api_football team ids only');
  });

  it('undoes a run named by its id, with an administrator and a reason', () => {
    const run = '0b7c2f9e-1d2a-4c3b-9e8f-7a6b5c4d3e2f';
    expect(
      parseArgs(['--undo-club-country', '--run', run, '--by', 'a@example.test', '--reason', 'r']),
    ).toMatchObject({ command: 'undo-club-country', run, by: 'a@example.test', reason: 'r' });
    expect(
      parseArgs(['--undo-club-country', '--run', 'last', '--by', 'a', '--reason', 'r']).error,
    ).toContain('--run');
    expect(parseArgs(['--undo-club-country', '--run', run, '--reason', 'r']).error).toContain(
      '--by',
    );
  });
});

const DATABASE_URL = process.env.DATABASE_URL;

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'a club’s country, against the real schema (T-2014, D-484)',
  () => {
    let pool: pg.Pool;
    const admin = randomUUID();
    const email = `t2014-${admin}@example.test`;
    const domestic = randomUUID();
    const other = randomUUID();
    const continental = randomUUID();
    const seasons = { domestic: randomUUID(), other: randomUUID(), continental: randomUUID() };
    const team = {
      home: randomUUID(), // domestic only
      both: randomUUID(), // domestic and continental
      abroad: randomUUID(), // continental only
      twice: randomUUID(), // two countries' domestic competitions
      welsh: randomUUID(), // in the exception list with a country
      held: randomUUID(), // in the exception list with none
      stated: randomUUID(), // already has a country
    };
    const base = 950_000_000 + Math.floor(Math.random() * 40_000_000);
    const welshId = String(base);
    const heldId = String(base + 1);
    const list = `${welshId},WAL,a Welsh club\n${heldId},,no country\n`;
    const only = Object.values(team);
    const fixtures: string[] = [];
    let runId = '';
    let codes: { first: { id: string; code: string }; second: { id: string; code: string } };

    const countryOf = async (id: string) =>
      (
        await pool.query<{ code: string | null }>(
          `SELECT co.code FROM team t LEFT JOIN country co ON co.id = t.country_id WHERE t.id = $1`,
          [id],
        )
      ).rows[0]?.code ?? null;

    const derive = async (client: pg.PoolClient, extra: Record<string, unknown> = {}) =>
      deriveClubCountries(
        client,
        {
          provider: 'api_football',
          by: email,
          reason: 'T-2014 spec',
          file: 'list',
          only,
          ...extra,
        },
        () => list,
      );

    beforeAll(async () => {
      pool = new pg.Pool({ connectionString: DATABASE_URL });
      const { rows } = await pool.query<{ id: string; code: string }>(
        `SELECT id, code FROM country WHERE code IN ('ENG', 'SCO') ORDER BY code`,
      );
      codes = { first: rows[0]!, second: rows[1]! };
      await pool.query(
        `INSERT INTO user_account
         (id, username, display_name, email, country_id, preferred_language, timezone,
          accepted_rules_at, status)
       VALUES ($1, $2, 'T-2014 admin', $3, $4, 'en', 'UTC', now(), 'active')`,
        [admin, `t2014_${admin.slice(0, 8)}`, email, codes.first.id],
      );
      await pool.query(
        `INSERT INTO user_role (user_id, role, reason) VALUES ($1, 'admin', 'T-2014 spec')`,
        [admin],
      );
      await pool.query(
        `INSERT INTO competition (id, name, kind, scope, gender, age_group, is_active, country_id)
         VALUES ($1, 'T-2014 league', 'league', 'domestic', 'men', 'senior', true, $4),
                ($2, 'T-2014 cup', 'cup', 'domestic', 'men', 'senior', true, $5),
                ($3, 'T-2014 continental', 'cup', 'continental', 'men', 'senior', true, NULL)`,
        [domestic, other, continental, codes.first.id, codes.second.id],
      );
      await pool.query(
        `INSERT INTO season (id, competition_id, label, start_date, end_date)
         VALUES ($1, $4, '2026/27', '2026-08-01', '2027-05-31'),
                ($2, $5, '2026/27', '2026-08-01', '2027-05-31'),
                ($3, $6, '2026/27', '2026-08-01', '2027-05-31')`,
        [seasons.domestic, seasons.other, seasons.continental, domestic, other, continental],
      );
      for (const [key, id] of Object.entries(team)) {
        await pool.query(
          `INSERT INTO team (id, name, kind, country_id, gender) VALUES ($1, $2, 'club', $3, 'men')`,
          [id, `T-2014 ${key}`, key === 'stated' ? codes.second.id : null],
        );
      }
      await pool.query(
        `INSERT INTO provider_mapping (provider, entity_type, external_id, internal_id)
         VALUES ('api_football', 'team', $1, $2), ('api_football', 'team', $3, $4)`,
        [welshId, team.welsh, heldId, team.held],
      );
      const play = async (season: string, home: string, away: string) => {
        const id = randomUUID();
        fixtures.push(id);
        await pool.query(
          `INSERT INTO fixture (id, season_id, kickoff_at, status) VALUES ($1, $2, '2026-09-01T15:00Z', 'finished')`,
          [id, season],
        );
        await pool.query(
          `INSERT INTO fixture_participant (fixture_id, team_id, side) VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
          [id, home, away],
        );
      };
      await play(seasons.domestic, team.home, team.both);
      await play(seasons.domestic, team.welsh, team.held);
      await play(seasons.domestic, team.twice, team.stated);
      await play(seasons.other, team.twice, team.stated);
      await play(seasons.continental, team.both, team.abroad);
    });

    afterAll(async () => {
      if (pool === undefined) return;
      const client = await pool.connect();
      try {
        await client.query(`SET session_replication_role = 'replica'`);
        await client.query(`DELETE FROM audit_log WHERE actor_id = $1`, [admin]);
      } finally {
        await client.query(`SET session_replication_role = 'origin'`);
        client.release();
      }
      await pool.query(`DELETE FROM fixture_participant WHERE fixture_id = ANY($1::uuid[])`, [
        fixtures,
      ]);
      await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [fixtures]);
      await pool.query(
        `DELETE FROM provider_mapping WHERE provider = 'api_football' AND entity_type = 'team' AND external_id IN ($1, $2)`,
        [welshId, heldId],
      );
      await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [only]);
      await pool.query(`DELETE FROM season WHERE id = ANY($1::uuid[])`, [Object.values(seasons)]);
      await pool.query(`DELETE FROM competition WHERE id = ANY($1::uuid[])`, [
        [domestic, other, continental],
      ]);
      await pool.query(`DELETE FROM user_role WHERE user_id = $1`, [admin]);
      await pool.query(`DELETE FROM user_account WHERE id = $1`, [admin]);
      await pool.end();
    });

    it('is refused to anyone but an active administrator', async () => {
      const client = await pool.connect();
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        expect(await derive(client, { by: 'nobody@example.test' })).toBe(1);
      } finally {
        error.mockRestore();
        client.release();
      }
      expect(await countryOf(team.home)).toBeNull();
    });

    it('writes nothing under --dry-run', async () => {
      const client = await pool.connect();
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      try {
        expect(await rolledBack(client, (dry) => derive(dry, { dryRun: true }))).toBe(0);
        const out = log.mock.calls.flat().join('\n');
        expect(out).toContain('Country set: 3');
        // Every club it would set, with its country, before anything is written.
        expect(out).toContain('Every club it would set (3):');
        expect(out).toContain(`  ${codes.first.code}  T-2014 home (no provider id)`);
        expect(out).toContain(`  WAL  T-2014 welsh (${welshId})  [exception list]`);
        expect(out).not.toContain('To undo it');
      } finally {
        log.mockRestore();
        client.release();
      }
      expect(await countryOf(team.home)).toBeNull();
      expect(await countryOf(team.welsh)).toBeNull();
    });

    it('sets what one domestic country or the list says, leaves the rest, audits each', async () => {
      const client = await pool.connect();
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      try {
        expect(await derive(client)).toBe(0);
        const out = log.mock.calls.flat().join('\n');
        expect(out).toContain(
          'Country set: 3 (2 from their domestic competitions, 1 from the exception list)',
        );
        expect(out).toContain(
          "Left without a country: 3 -- international competitions only 1, two countries' domestic competitions 1, held by the exception list 1, no match stored 0.",
        );
      } finally {
        log.mockRestore();
        client.release();
      }
      expect(await countryOf(team.home)).toBe(codes.first.code);
      expect(await countryOf(team.both)).toBe(codes.first.code);
      expect(await countryOf(team.held)).toBeNull();
      expect(await countryOf(team.welsh)).toBe('WAL');
      expect(await countryOf(team.abroad)).toBeNull();
      expect(await countryOf(team.twice)).toBeNull();
      expect(await countryOf(team.stated)).toBe(codes.second.code);
      const audit = await pool.query<{
        target_id: string;
        previous: unknown;
        next: { country: string; source: string; run: string };
      }>(
        `SELECT target_id, previous, next FROM audit_log WHERE actor_id = $1 AND action = 'team.country' ORDER BY target_id`,
        [admin],
      );
      expect(audit.rows).toHaveLength(3);
      const welsh = audit.rows.find((row) => row.target_id === team.welsh);
      expect(welsh?.previous).toEqual({ country: null });
      expect(welsh?.next).toMatchObject({ country: 'WAL', source: 'exception_list' });
      // One run id on every row, the one the undo takes.
      expect(new Set(audit.rows.map((row) => row.next.run)).size).toBe(1);
      runId = audit.rows[0]!.next.run;
    });

    it('writes nothing more on a second run, and never touches a club that has a country', async () => {
      const client = await pool.connect();
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      try {
        expect(await derive(client)).toBe(0);
        expect(log.mock.calls.flat().join('\n')).toContain('Country set: 0');
      } finally {
        log.mockRestore();
        client.release();
      }
      const audit = await pool.query(
        `SELECT 1 FROM audit_log WHERE actor_id = $1 AND action = 'team.country'`,
        [admin],
      );
      expect(audit.rowCount).toBe(3);
    });

    it('undoes a run where the country is still its own, audited, and leaves one changed since', async () => {
      // An editor's change after the run: the undo must leave it.
      await pool.query(`UPDATE team SET country_id = $2 WHERE id = $1`, [
        team.both,
        codes.second.id,
      ]);
      const client = await pool.connect();
      const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
      const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        const undo = (run: string) =>
          undoClubCountries(client, { by: email, reason: 'T-2014 spec undo', run });
        expect(await undo(randomUUID())).toBe(1);
        expect(await undo(runId)).toBe(0);
        expect(log.mock.calls.flat().join('\n')).toContain(
          `Run ${runId}: 2 of 3 countries cleared`,
        );
      } finally {
        log.mockRestore();
        error.mockRestore();
        client.release();
      }
      expect(await countryOf(team.home)).toBeNull();
      expect(await countryOf(team.welsh)).toBeNull();
      expect(await countryOf(team.both)).toBe(codes.second.code);
      const audit = await pool.query<{ previous: { country: string }; next: unknown }>(
        `SELECT previous, next FROM audit_log
          WHERE actor_id = $1 AND action = 'team.country' AND next ? 'undo_of_run'`,
        [admin],
      );
      expect(audit.rows).toHaveLength(2);
      expect(audit.rows.map((row) => row.previous.country).sort()).toEqual(
        [codes.first.code, 'WAL'].sort(),
      );
      expect(audit.rows[0]!.next).toEqual({ country: null, undo_of_run: runId });
    });
  },
);
