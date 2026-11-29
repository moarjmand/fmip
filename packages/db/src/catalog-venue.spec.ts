import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { promisify } from 'node:util';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error -- a plain script, deliberately not part of the TypeScript build.
import * as script from '../scripts/catalog.mjs';

const parseArgs = script.parseArgs as (argv: string[]) => Record<string, unknown> & {
  error?: string;
};
const venueNotHeldNote = script.venueNotHeldNote as (venue: string) => string;

/**
 * An editor's ground for one match (T-1986, D-472; aud-2026-11-27-01, UEFA's
 * move of Beşiktaş v Hapoel Be'er Sheva to Batumi): `fixture.venue_source`
 * (`provider` | `editor`), `catalog.mjs --set-venue` setting the ground, the
 * neutral mark and the owner in one audited write (rule 10), and
 * `--release-venue` handing it back. A ground that is not held is refused:
 * none is invented. The ingestion's side (the feed never moves an editor's
 * ground) is `apps/api/.../ingestion/internal/fixture-venue.spec.ts`.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const SCRIPT = join(__dirname, '..', 'scripts', 'catalog.mjs');
const run = promisify(execFile);

async function catalog(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await run(process.execPath, [SCRIPT, ...args], {
      env: { ...process.env, DATABASE_URL },
    });
    return { code: 0, stdout, stderr };
  } catch (error) {
    const e = error as { code: number; stdout: string; stderr: string };
    return { code: e.code, stdout: e.stdout, stderr: e.stderr };
  }
}

const FIXTURE = '7f0c2a52-3b1e-4c9d-8a40-2f7d1c0e9b11';
const VENUE = 'c3d1e7a0-5b2f-4e8a-9c61-0d4b7e2f8a33';

describe('--set-venue and --release-venue, parsed', () => {
  const by = ['--by', 'editor@example.test'];
  const why = ['--reason', 'UEFA moved the match to Batumi (uefa.com, 2026-10-30)'];

  it('reads a fixture and a venue by UUID, the neutral mark, the actor and the reason', () => {
    expect(
      parseArgs([
        '--set-venue',
        '--fixture',
        FIXTURE,
        '--venue',
        VENUE,
        '--neutral',
        ...by,
        ...why,
      ]),
    ).toEqual({
      command: 'set-venue',
      fixture: FIXTURE,
      venue: VENUE,
      neutral: true,
      by: 'editor@example.test',
      reason: 'UEFA moved the match to Batumi (uefa.com, 2026-10-30)',
    });
    expect(
      parseArgs([
        '--set-venue',
        '--fixture',
        FIXTURE.toUpperCase(),
        '--venue',
        VENUE,
        '--not-neutral',
        ...by,
        ...why,
      ]),
    ).toMatchObject({ fixture: FIXTURE, neutral: false });
    expect(parseArgs(['--release-venue', '--fixture', FIXTURE, ...by, ...why])).toEqual({
      command: 'release-venue',
      fixture: FIXTURE,
      by: 'editor@example.test',
      reason: 'UEFA moved the match to Batumi (uefa.com, 2026-10-30)',
    });
  });

  it('names a match by its UUID only, never by team names (rule 1)', () => {
    for (const fixture of ['Besiktas-Hapoel', '12345', 'e80ce516']) {
      expect(
        parseArgs([
          '--set-venue',
          '--fixture',
          fixture,
          '--venue',
          VENUE,
          '--neutral',
          ...by,
          ...why,
        ]).error,
      ).toContain('--fixture');
    }
    expect(
      parseArgs([
        '--set-venue',
        '--fixture',
        FIXTURE,
        '--venue',
        'Batumi Stadium',
        '--neutral',
        ...by,
        ...why,
      ]).error,
    ).toContain('--venue');
    // Positional ids are not read: every value has its flag.
    expect(parseArgs(['--set-venue', FIXTURE, VENUE, '--neutral', ...by, ...why]).error).toContain(
      'Unexpected argument',
    );
  });

  it('needs the neutral mark said, once', () => {
    const base = ['--set-venue', '--fixture', FIXTURE, '--venue', VENUE, ...by, ...why];
    expect(parseArgs(base).error).toContain('--neutral or --not-neutral');
    expect(parseArgs([...base, '--neutral', '--not-neutral']).error).toContain(
      '--neutral or --not-neutral',
    );
  });

  it('needs an actor and a reason for both, and a release takes no ground', () => {
    for (const verb of ['--set-venue', '--release-venue']) {
      const ground = verb === '--set-venue' ? ['--venue', VENUE, '--neutral'] : [];
      expect(parseArgs([verb, '--fixture', FIXTURE, ...ground, ...why]).error).toContain('--by');
      expect(parseArgs([verb, '--fixture', FIXTURE, ...ground, ...by]).error).toContain('--reason');
      expect(
        parseArgs([verb, '--fixture', FIXTURE, ...ground, ...by, '--reason', '  ']).error,
      ).toContain('--reason');
    }
    expect(
      parseArgs(['--release-venue', '--fixture', FIXTURE, '--venue', VENUE, ...by, ...why]).error,
    ).toContain('--release-venue takes only');
  });

  it('says how a ground is added when it is not held, and makes none', () => {
    const note = venueNotHeldNote(VENUE);
    expect(note).toContain(`No venue ${VENUE} is held`);
    expect(note).toContain('never makes one');
    expect(note).toContain('--adopt-venues');
    expect(note).toContain('--list --type venue');
  });
});

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'an editor’s ground for one match (T-1986, D-472)',
  () => {
    let pool: pg.Pool;
    const editor = randomUUID();
    const reader = randomUUID();
    const email = `t1986-${editor}@example.test`;
    const readerEmail = `t1986-${reader}@example.test`;
    const competition = randomUUID();
    const season = randomUUID();
    const fixture = randomUUID();
    const schemaFixture = randomUUID();
    const istanbul = randomUUID();
    const batumi = randomUUID();
    const missing = randomUUID();

    type Ground = {
      venue_id: string | null;
      is_neutral_venue: boolean;
      venue_source: string;
    };
    const groundOf = async (id: string): Promise<Ground | undefined> =>
      (
        await pool.query<Ground>(
          `SELECT venue_id, is_neutral_venue, venue_source FROM fixture WHERE id = $1`,
          [id],
        )
      ).rows[0];
    const audits = async () =>
      (
        await pool.query<{
          action: string;
          target_type: string;
          target_id: string;
          reason: string;
          previous: unknown;
          next: unknown;
        }>(
          `SELECT action, target_type, target_id, reason, previous, next FROM audit_log
            WHERE actor_id = $1 ORDER BY created_at, id`,
          [editor],
        )
      ).rows;

    beforeAll(async () => {
      pool = new pg.Pool({ connectionString: DATABASE_URL });
      const country = await pool.query<{ id: string }>(`SELECT id FROM country LIMIT 1`);
      for (const [id, name, mail] of [
        [editor, 'editor', email],
        [reader, 'reader', readerEmail],
      ] as const) {
        await pool.query(
          `INSERT INTO user_account
             (id, username, display_name, email, country_id, preferred_language, timezone,
              accepted_rules_at, status)
           VALUES ($1, $2, $3, $4, $5, 'en', 'UTC', now(), 'active')`,
          [id, `t1986_${name[0]}_${id.slice(0, 8)}`, `T-1986 ${name}`, mail, country.rows[0]?.id],
        );
      }
      await pool.query(
        `INSERT INTO user_role (user_id, role, reason) VALUES ($1, 'editor', 'T-1986 spec')`,
        [editor],
      );
      await pool.query(
        `INSERT INTO competition (id, name, kind, scope, gender)
         VALUES ($1, 'T-1986 Cup', 'cup', 'continental', 'men')`,
        [competition],
      );
      await pool.query(
        `INSERT INTO season (id, competition_id, label, start_date, end_date, is_current)
         VALUES ($1, $2, '2026/27', '2026-07-01', '2027-05-30', false)`,
        [season, competition],
      );
      await pool.query(
        `INSERT INTO venue (id, name, city)
         VALUES ($1, 'T-1986 Stadium', 'Istanbul'), ($2, 'T-1986 Batumi Stadium', 'Batumi')`,
        [istanbul, batumi],
      );
      await pool.query(
        `INSERT INTO fixture (id, season_id, kickoff_at, status, venue_id)
         VALUES ($1, $3, '2026-11-26T17:45Z', 'finished', $4),
                ($2, $3, '2026-11-26T17:45Z', 'finished', NULL)`,
        [fixture, schemaFixture, season, istanbul],
      );
    });

    afterAll(async () => {
      if (pool === undefined) return;
      const client = await pool.connect();
      try {
        await client.query(`SET session_replication_role = 'replica'`);
        await client.query(`DELETE FROM audit_log WHERE actor_id = ANY($1::uuid[])`, [
          [editor, reader],
        ]);
      } finally {
        await client.query(`SET session_replication_role = 'origin'`);
        client.release();
      }
      await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [
        [fixture, schemaFixture],
      ]);
      await pool.query(`DELETE FROM venue WHERE id = ANY($1::uuid[])`, [[istanbul, batumi]]);
      await pool.query(`DELETE FROM season WHERE id = $1`, [season]);
      await pool.query(`DELETE FROM competition WHERE id = $1`, [competition]);
      await pool.query(`DELETE FROM user_account WHERE id = ANY($1::uuid[])`, [[editor, reader]]);
      await pool.end();
    });

    describe('the schema', () => {
      it('gives every match the feed’s ground by default', async () => {
        expect(await groundOf(schemaFixture)).toEqual({
          venue_id: null,
          is_neutral_venue: false,
          venue_source: 'provider',
        });
      });

      it('knows two owners only, and an editor’s ground always names one', async () => {
        // On the match that has a ground, so only the owner's check can refuse.
        await expect(
          pool.query(`UPDATE fixture SET venue_source = 'admin' WHERE id = $1`, [fixture]),
        ).rejects.toMatchObject({ constraint: 'fixture_venue_source_known' });
        await expect(
          pool.query(`UPDATE fixture SET venue_source = NULL WHERE id = $1`, [schemaFixture]),
        ).rejects.toMatchObject({ code: '23502' });
        await expect(
          pool.query(`UPDATE fixture SET venue_source = 'editor' WHERE id = $1`, [schemaFixture]),
        ).rejects.toMatchObject({ constraint: 'fixture_editor_venue_named' });
      });
    });

    describe('the command', () => {
      const setVenue = (venue: string, neutral: '--neutral' | '--not-neutral', by = email) =>
        catalog([
          '--set-venue',
          '--fixture',
          fixture,
          '--venue',
          venue,
          neutral,
          '--by',
          by,
          '--reason',
          'UEFA moved the match to Batumi (uefa.com notice)',
        ]);

      it('refuses a ground that is not held, says how one is added, and writes nothing', async () => {
        const out = await setVenue(missing, '--neutral');
        expect(out.code).toBe(1);
        expect(out.stderr).toContain(`No venue ${missing} is held`);
        expect(out.stderr).toContain('--adopt-venues');
        expect(await groundOf(fixture)).toEqual({
          venue_id: istanbul,
          is_neutral_venue: false,
          venue_source: 'provider',
        });
        expect(await audits()).toEqual([]);
      });

      it('refuses an actor who is neither an editor nor an administrator', async () => {
        const out = await setVenue(batumi, '--neutral', readerEmail);
        expect(out.code).toBe(1);
        expect(out.stderr).toContain('not an active editor or administrator');
        expect(out.stderr).toContain('Nothing was written');
        expect((await groundOf(fixture))?.venue_source).toBe('provider');
        // Nor an address no account has.
        const nobody = await setVenue(batumi, '--neutral', `nobody-${reader}@example.test`);
        expect(nobody.code).toBe(1);
        expect(nobody.stderr).toContain('not an active editor or administrator');
        expect((await groundOf(fixture))?.venue_source).toBe('provider');
        expect(await audits()).toEqual([]);
      });

      it('refuses a match that is not held', async () => {
        const out = await catalog([
          '--release-venue',
          '--fixture',
          missing,
          '--by',
          email,
          '--reason',
          'T-1986 spec',
        ]);
        expect(out.code).toBe(1);
        expect(out.stderr).toContain(`No match ${missing} is held`);
      });

      it('sets the ground as the editor’s, neutral, and audits it with the ground before', async () => {
        const out = await setVenue(batumi, '--neutral');
        expect(out.code).toBe(0);
        expect(out.stdout).toContain('T-1986 Batumi Stadium (neutral), editor');
        expect(await groundOf(fixture)).toEqual({
          venue_id: batumi,
          is_neutral_venue: true,
          venue_source: 'editor',
        });

        const rows = await audits();
        expect(rows).toEqual([
          {
            action: 'fixture.venue',
            target_type: 'fixture',
            target_id: fixture,
            reason: 'UEFA moved the match to Batumi (uefa.com notice)',
            previous: {
              venue_id: istanbul,
              venue_name: 'T-1986 Stadium',
              is_neutral_venue: false,
              venue_source: 'provider',
            },
            next: {
              venue_id: batumi,
              venue_name: 'T-1986 Batumi Stadium',
              is_neutral_venue: true,
              venue_source: 'editor',
            },
          },
        ]);
        // The time of the decision is the audit row's own, from the database clock.
        const { rows: stamped } = await pool.query<{ created_at: Date }>(
          `SELECT created_at FROM audit_log WHERE actor_id = $1`,
          [editor],
        );
        expect(stamped[0]?.created_at).toBeInstanceOf(Date);
      });

      it('hands it back: the feed’s again, not neutral, the ground kept until an answer names one', async () => {
        const out = await catalog([
          '--release-venue',
          '--fixture',
          fixture,
          '--by',
          email,
          '--reason',
          'UEFA corrected its feed',
        ]);
        expect(out.code).toBe(0);
        // It says that the ground stays and how a wrong one is undone.
        expect(out.stdout).toContain('Releasing does not restore the ground');
        expect(await groundOf(fixture)).toEqual({
          venue_id: batumi,
          is_neutral_venue: false,
          venue_source: 'provider',
        });
        const rows = await audits();
        expect(rows).toHaveLength(2);
        expect(rows[1]).toMatchObject({
          action: 'fixture.venue',
          reason: 'UEFA corrected its feed',
          previous: { venue_id: batumi, is_neutral_venue: true, venue_source: 'editor' },
          next: { venue_id: batumi, is_neutral_venue: false, venue_source: 'provider' },
        });

        // Released twice: nothing to do, and no second row.
        const again = await catalog([
          '--release-venue',
          '--fixture',
          fixture,
          '--by',
          email,
          '--reason',
          'again',
        ]);
        expect(again.code).toBe(0);
        expect(again.stdout).toContain('already the feed');
        expect(await audits()).toHaveLength(2);
      });
    });
  },
);
