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
const heldBackNote = script.heldBackNote as (
  provider: string,
  row: { name: string; city: string | null; external_id: string },
  grounds: string[],
) => string;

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
    expect(note).toContain('--add-venue');
    expect(note).toContain('--by <address>');
  });

  it('says of a queued ground held back the exact --map line, never a link of its own', () => {
    const row = { name: 'Batumi Stadium', city: ' Batumi ', external_id: '20999' };
    const note = heldBackNote('api_football', row, [VENUE]);
    expect(note).toContain('Batumi Stadium, Batumi (api_football 20999) is not adopted');
    expect(note).toContain(`--map --type venue --external-id 20999 --to ${VENUE}`);
    expect(note).not.toContain('--provider');
    expect(heldBackNote('highlightly', row, [VENUE])).toContain(
      `--to ${VENUE} --provider highlightly`,
    );
  });
});

describe('--add-venue, parsed', () => {
  const by = ['--by', 'editor@example.test'];
  const why = ['--reason', 'UEFA, 2026-10-30: the match moves to Batumi'];
  const ground = ['--name', ' Batumi Stadium ', '--city', 'Batumi'];

  it('reads the name, the city, a FIFA country code, the actor and the source', () => {
    expect(parseArgs(['--add-venue', ...ground, '--country', 'geo', ...by, ...why])).toEqual({
      command: 'add-venue',
      name: 'Batumi Stadium',
      city: 'Batumi',
      country: 'GEO',
      by: 'editor@example.test',
      reason: 'UEFA, 2026-10-30: the match moves to Batumi',
    });
    expect(parseArgs(['--add-venue', ...ground, ...by, ...why])).toMatchObject({ country: null });
    // Inner runs of spaces are tidied as an adopted name is (T-1711).
    expect(
      parseArgs(['--add-venue', '--name', 'Batumi   Stadium', '--city', ' Batumi', ...by, ...why]),
    ).toMatchObject({ name: 'Batumi Stadium', city: 'Batumi' });
  });

  it('refuses an empty name or city, a country that is not a FIFA code, and no actor or source', () => {
    expect(parseArgs(['--add-venue', '--city', 'Batumi', ...by, ...why]).error).toContain('--name');
    expect(
      parseArgs(['--add-venue', '--name', '  ', '--city', 'Batumi', ...by, ...why]).error,
    ).toContain('--name');
    expect(parseArgs(['--add-venue', '--name', 'Batumi Stadium', ...by, ...why]).error).toContain(
      '--city',
    );
    for (const country of ['GE', 'Georgia', 'G3O']) {
      expect(
        parseArgs(['--add-venue', ...ground, '--country', country, ...by, ...why]).error,
      ).toContain('--country');
    }
    expect(parseArgs(['--add-venue', ...ground, ...why]).error).toContain('--by');
    expect(parseArgs(['--add-venue', ...ground, ...by]).error).toContain('--reason');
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
    const added = `T-1986 Added Ground ${editor.slice(0, 8)}`;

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
      await pool.query(`DELETE FROM venue WHERE id = ANY($1::uuid[]) OR name = $2`, [
        [istanbul, batumi],
        added,
      ]);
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

    describe('a ground added by hand', () => {
      const addVenue = (country: string | null, by = email) =>
        catalog([
          '--add-venue',
          '--name',
          added,
          '--city',
          'Batumi',
          ...(country === null ? [] : ['--country', country]),
          '--by',
          by,
          '--reason',
          'UEFA announcement, 2026-10-30',
        ]);
      const heldAs = async () =>
        (
          await pool.query<{ id: string; city: string | null; code: string | null }>(
            `SELECT v.id, v.city, c.code FROM venue v LEFT JOIN country c ON c.id = v.country_id
              WHERE v.name = $1`,
            [added],
          )
        ).rows;
      const venueAudits = async () =>
        (await audits()).filter((row) => row.action === 'catalog.venue_added');

      it('refuses a country no row has, and an actor without the role, writing nothing', async () => {
        const unknown = await addVenue('ZZZ');
        expect(unknown.code).toBe(1);
        expect(unknown.stderr).toContain('No country has the FIFA code ZZZ');
        const byReader = await addVenue('GEO', readerEmail);
        expect(byReader.code).toBe(1);
        expect(byReader.stderr).toContain('not an active editor or administrator');
        expect(await heldAs()).toEqual([]);
        expect(await venueAudits()).toEqual([]);
      });

      it('adds one ground with no provider id, audited, and prints its UUID', async () => {
        const out = await addVenue('geo');
        expect(out.code).toBe(0);
        const rows = await heldAs();
        expect(rows).toHaveLength(1);
        const id = rows[0]?.id ?? '';
        expect(rows[0]).toMatchObject({ city: 'Batumi', code: 'GEO' });
        expect(out.stdout).toContain(`${added}, Batumi -> ${id}`);

        const { rows: mapped } = await pool.query(
          `SELECT 1 FROM provider_mapping WHERE entity_type = 'venue' AND internal_id = $1`,
          [id],
        );
        expect(mapped).toEqual([]);

        expect(await venueAudits()).toEqual([
          {
            action: 'catalog.venue_added',
            target_type: 'venue',
            target_id: id,
            reason: 'UEFA announcement, 2026-10-30',
            previous: null,
            next: { name: added, city: 'Batumi', country: 'GEO', provider: null },
          },
        ]);

        // The ground it made is one --set-venue takes.
        const set = await catalog([
          '--set-venue',
          '--fixture',
          fixture,
          '--venue',
          id,
          '--neutral',
          '--by',
          email,
          '--reason',
          'UEFA announcement, 2026-10-30',
        ]);
        expect(set.code).toBe(0);
        expect(await groundOf(fixture)).toEqual({
          venue_id: id,
          is_neutral_venue: true,
          venue_source: 'editor',
        });
        // Released and moved off, so the spec's rows can be removed.
        await catalog(['--release-venue', '--fixture', fixture, '--by', email, '--reason', 'done']);
        await pool.query(`UPDATE fixture SET venue_id = $2 WHERE id = $1`, [fixture, istanbul]);
      });

      it('refuses a second ground with exactly that name and city, and names the one held', async () => {
        const [first] = await heldAs();
        const again = await addVenue('GEO');
        expect(again.code).toBe(1);
        expect(again.stderr).toContain(`already held: ${first?.id}`);
        expect(again.stderr).toContain('Nothing was written');
        // The same name and city in other case and spacing is the same answer.
        const spelled = await catalog([
          '--add-venue',
          '--name',
          added.toLowerCase().replace(' ', '   '),
          '--city',
          ' BATUMI ',
          '--by',
          email,
          '--reason',
          'UEFA announcement, 2026-10-30',
        ]);
        expect(spelled.code).toBe(1);
        expect(spelled.stderr).toContain(`already held: ${first?.id}`);
        expect(await heldAs()).toHaveLength(1);
        expect(await venueAudits()).toHaveLength(1);
      });

      // The review's blocker (rev-2026-11-29-12): the feed names the ground
      // added by hand, its id is queued, and --adopt-venues (run unattended
      // every 6 hours) would make it twice. football_data_org, because no
      // other spec queues a ground for it and no spec keeps its detail asks.
      describe('when the feed names it later', () => {
        const provider = 'football_data_org';
        const twin = `t1986-twin-${editor.slice(0, 8)}`;
        const other = `t1986-other-${editor.slice(0, 8)}`;
        const otherName = `T-1986 Other Ground ${editor.slice(0, 8)}`;
        const queueOf = async (externalId: string) =>
          (
            await pool.query<{ status: string; resolved_internal_id: string | null }>(
              `SELECT status, resolved_internal_id FROM unresolved_entity
                WHERE provider = $1 AND entity_type = 'venue' AND external_id = $2`,
              [provider, externalId],
            )
          ).rows[0];

        beforeAll(async () => {
          await pool.query(
            `INSERT INTO unresolved_entity (provider, entity_type, external_id, payload)
             VALUES ($1, 'venue', $2, $3), ($1, 'venue', $4, $5)`,
            [
              provider,
              twin,
              // The provider's spelling: other case, padded, a doubled space.
              JSON.stringify({
                name: ` ${added.toUpperCase().replace(' ', '  ')} `,
                city: 'batumi',
              }),
              other,
              JSON.stringify({ name: otherName, city: 'Batumi' }),
            ],
          );
        });

        afterAll(async () => {
          await pool.query(
            `DELETE FROM provider_mapping WHERE provider = $1 AND entity_type = 'venue'
                AND external_id = ANY($2::text[])`,
            [provider, [twin, other]],
          );
          await pool.query(
            `DELETE FROM unresolved_entity WHERE provider = $1 AND entity_type = 'venue'
                AND external_id = ANY($2::text[])`,
            [provider, [twin, other]],
          );
          await pool.query(`DELETE FROM venue WHERE name = $1`, [otherName]);
        });

        it('holds back the ground added by hand, says the --map line, and adopts the rest as before', async () => {
          const [hand] = await heldAs();
          const out = await catalog(['--adopt-venues', '--provider', provider, '--by', email]);
          expect(out.code).toBe(0);
          expect(out.stdout).toContain(`(${provider} ${twin}) is not adopted`);
          expect(out.stdout).toContain(
            `--map --type venue --external-id ${twin} --to ${hand?.id} --provider ${provider}`,
          );

          // No second row for the ground added by hand, and its id still waits.
          expect(await heldAs()).toHaveLength(1);
          expect(await queueOf(twin)).toEqual({ status: 'pending', resolved_internal_id: null });
          const { rows: mapped } = await pool.query(
            `SELECT 1 FROM provider_mapping WHERE provider = $1 AND entity_type = 'venue'
                AND external_id = $2`,
            [provider, twin],
          );
          expect(mapped).toEqual([]);

          // A ground under another name is adopted as before: a row, its mapping, the queue resolved.
          const { rows: adopted } = await pool.query<{ id: string }>(
            `SELECT v.id FROM venue v
               JOIN provider_mapping m ON m.internal_id = v.id AND m.entity_type = 'venue'
              WHERE v.name = $1 AND m.provider = $2 AND m.external_id = $3`,
            [otherName, provider, other],
          );
          expect(adopted).toHaveLength(1);
          expect(await queueOf(other)).toMatchObject({
            status: 'resolved',
            resolved_internal_id: adopted[0]?.id,
          });

          // Run again: the held-back ground is still held back, and nothing else waits.
          const again = await catalog(['--adopt-venues', '--provider', provider, '--by', email]);
          expect(again.stdout).toContain(`(${provider} ${twin}) is not adopted`);
          expect(again.stdout).toContain('No other venue is waiting to be adopted.');
          expect(await heldAs()).toHaveLength(1);

          // Once a person places the id on it, the queue no longer lists it.
          const map = await catalog([
            '--map',
            '--type',
            'venue',
            '--external-id',
            twin,
            '--to',
            hand?.id ?? '',
            '--provider',
            provider,
            '--by',
            email,
          ]);
          expect(map.code).toBe(0);
          const after = await catalog(['--adopt-venues', '--provider', provider, '--by', email]);
          expect(after.stdout).not.toContain('is not adopted');
          expect(await heldAs()).toHaveLength(1);
          // Five runs of the script, each its own process.
        }, 60_000);
      });
    });
  },
);
