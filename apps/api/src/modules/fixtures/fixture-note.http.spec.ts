import { randomUUID } from 'node:crypto';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type { FixtureNoteListResponse, MatchCentre } from '@fmip/contracts';
import { FIXTURE_NOTE_LIMIT } from '@fmip/contracts';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { withTriggersOff } from '../../testing/cleanup';
import { CaptureMailer, MAILER } from '../identity/internal/mailer';
import { DEFAULT_IDENTITY_OPTIONS, IDENTITY_OPTIONS } from '../identity/identity.service';
import { FixturesModule } from './fixtures.module';

/**
 * An editor's sourced note on a match page (T-1987, D-473): the table holds
 * the closed lists and the source; only an editor or an administrator writes,
 * edits or withdraws one, each with a reason and an audit row naming the
 * actor and the note before (rule 10); the match centre carries the notes in
 * force and nothing else changes on the match.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const ENGLAND = '00000000-0000-4000-8000-000000000101';
const PL_2025 = '00000000-0000-4000-8000-000000000302';
const REGULAR_SEASON = '00000000-0000-4000-8000-000000000401';

const STOP = {
  kind: 'play_stopped',
  cause: 'crowd_trouble',
  minute: 26,
  duration_minutes: 30,
  source_name: 'UEFA',
  source_url: 'https://www.uefa.com/uefaeuropaleague/news/',
  reason: 'aud-2026-11-27-01: UEFA match report',
};

function cookieValue(setCookie: string | string[] | undefined): string {
  const header = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  return /^fmip_session=([^;]*)/.exec(header ?? '')?.[1] ?? '';
}

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('match notes', () => {
  let app: NestFastifyApplication;
  let pool: Pool;
  const cookies = new Map<string, string>();
  const ids = new Map<string, string>();
  const editor = `fn_${RUN}e`;
  const admin = `fn_${RUN}a`;
  const member = `fn_${RUN}m`;
  const teams = [randomUUID(), randomUUID()];
  const played = randomUUID();
  const upcoming = randomUUID();
  const fixtures: string[] = [played, upcoming];

  async function register(username: string): Promise<void> {
    const response = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: {
        username,
        display_name: `Member ${username}`,
        email: `${username}@example.test`,
        password: 'a perfectly fine passphrase',
        country_id: ENGLAND,
        preferred_language: 'en',
        timezone: 'Europe/London',
        accept_rules: true,
      },
    });
    expect(response.statusCode).toBe(201);
    cookies.set(username, cookieValue(response.headers['set-cookie']));
    const { rows } = await pool.query<{ id: string }>(
      `UPDATE user_account SET email_verified_at = now() WHERE username = $1 RETURNING id`,
      [username],
    );
    ids.set(username, rows[0]!.id);
  }

  const as = (username: string | null) =>
    username === null ? {} : { cookie: `fmip_session=${cookies.get(username) ?? ''}` };
  const send = (method: 'POST' | 'PUT', url: string, who: string | null, payload: unknown) =>
    app.inject({ method, url, headers: as(who), payload: payload as Record<string, unknown> });
  const write = (fixture: string, who: string | null, payload: unknown) =>
    send('POST', `/admin/fixtures/${fixture}/notes`, who, payload);
  const centre = async (fixture: string) =>
    (await app.inject({ method: 'GET', url: `/fixtures/${fixture}` })).json<MatchCentre>();
  const audits = async () =>
    (
      await pool.query<{
        action: string;
        actor_id: string;
        reason: string;
        previous: Record<string, unknown> | null;
        next: Record<string, unknown>;
      }>(
        `SELECT action, actor_id, reason, previous, next FROM audit_log
          WHERE target_type = 'fixture' AND target_id = ANY($1::text[]) ORDER BY created_at, id`,
        [fixtures],
      )
    ).rows;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [DatabaseModule, FixturesModule] })
      .overrideProvider(MAILER)
      .useValue(new CaptureMailer())
      .overrideProvider(IDENTITY_OPTIONS)
      .useValue({
        ...DEFAULT_IDENTITY_OPTIONS,
        sessionSecret: 'test-secret-'.repeat(4),
        webBaseUrl: 'http://web.test',
        cookieSecure: false,
      })
      .compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    pool = new Pool({ connectionString: DATABASE_URL });

    await register(editor);
    await register(admin);
    await register(member);
    await pool.query(
      `INSERT INTO user_role (user_id, role, granted_by, reason)
       VALUES ($1, 'editor', $1, 'the match note test'),
              ($2, 'admin', $2, 'the match note test')`,
      [ids.get(editor), ids.get(admin)],
    );
    for (const [index, id] of teams.entries()) {
      await pool.query(
        `INSERT INTO team (id, country_id, name, short_name, kind, gender)
         VALUES ($1, $2, $3, $4, 'club', 'men')`,
        [id, ENGLAND, `Note ${index}${RUN}`, `FN${index}`],
      );
    }
    for (const [id, when, status] of [
      [played, `now() - interval '3 days'`, 'finished'],
      [upcoming, `now() + interval '3 days'`, 'scheduled'],
    ] as const) {
      await pool.query(
        `INSERT INTO fixture (id, season_id, stage_id, round, kickoff_at, status)
         VALUES ($1, $2, $3, 'Matchday', ${when}, $4)`,
        [id, PL_2025, REGULAR_SEASON, status],
      );
      await pool.query(
        `INSERT INTO fixture_participant (fixture_id, team_id, side)
         VALUES ($1, $2, 'home'), ($1, $3, 'away')`,
        [id, teams[0], teams[1]],
      );
    }
  });

  afterAll(async () => {
    await withTriggersOff(pool, async (client) => {
      await client.query(
        `DELETE FROM audit_log WHERE target_type = 'fixture' AND target_id = ANY($1::text[])`,
        [fixtures],
      );
    });
    await pool.query(`DELETE FROM fixture_note WHERE fixture_id = ANY($1::uuid[])`, [fixtures]);
    await pool.query(`DELETE FROM fixture_participant WHERE fixture_id = ANY($1::uuid[])`, [
      fixtures,
    ]);
    await pool.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [fixtures]);
    await pool.query(`DELETE FROM user_account WHERE username LIKE $1`, [`fn_${RUN}%`]);
    await pool.query(`DELETE FROM team WHERE id = ANY($1::uuid[])`, [teams]);
    await pool.end();
    await app.close();
  });

  describe('the table', () => {
    /** Inserts `columns` over a whole note, in a transaction rolled back after: nothing is left. */
    const attempt = async (columns: Record<string, unknown>): Promise<void> => {
      const row = {
        fixture_id: played,
        kind: 'play_stopped',
        cause: 'crowd_trouble',
        source_name: 'UEFA',
        source_url: 'https://www.uefa.com/',
        created_by: ids.get(editor),
        ...columns,
      };
      const names = Object.keys(row);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(
          `INSERT INTO fixture_note (${names.join(', ')})
           VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})`,
          Object.values(row),
        );
      } finally {
        await client.query('ROLLBACK');
        client.release();
      }
    };
    const refused = (columns: Record<string, unknown>, check: string) =>
      expect(attempt(columns)).rejects.toThrow(check);

    it('refuses a kind or a cause outside the closed lists', async () => {
      await refused({ kind: 'abandoned' }, 'fixture_note_kind_known');
      await refused({ cause: 'referee' }, 'fixture_note_cause_known');
    });

    it('refuses a note without its source, or with a source that is not an https page', async () => {
      await refused({ source_name: '  ' }, 'fixture_note_source_name_given');
      await refused({ source_url: 'http://www.uefa.com/' }, 'fixture_note_source_url_https');
      await refused({ source_url: 'https://localhost/' }, 'fixture_note_source_url_https');
      await refused({ source_url: 'javascript:alert(1)' }, 'fixture_note_source_url_https');
    });

    it('keeps the minute and the duration to a stop, in range', async () => {
      await refused({ kind: 'venue_moved', minute: 26 }, 'fixture_note_minutes_only_for_a_stop');
      await refused(
        { kind: 'behind_closed_doors', duration_minutes: 30 },
        'fixture_note_minutes_only_for_a_stop',
      );
      await refused({ minute: 0 }, 'fixture_note_minute_range');
      await refused({ duration_minutes: 601 }, 'fixture_note_duration_range');
    });

    it('keeps a withdrawal whole: who, when and why together', async () => {
      await refused({ withdrawn_at: new Date() }, 'fixture_note_withdrawn_is_whole');
      await refused(
        { withdrawn_at: new Date(), withdrawn_by: ids.get(editor), withdraw_reason: ' ' },
        'fixture_note_withdraw_reason_given',
      );
      await refused({ updated_at: new Date() }, 'fixture_note_updated_is_whole');
    });

    it('takes a whole, sourced note', async () => {
      await expect(
        attempt({ cause: 'not_stated', minute: 26, source_url: 'https://www.uefa.com/x' }),
      ).resolves.toBeUndefined();
      await expect(
        attempt({ kind: 'venue_moved', cause: 'security', source_name: 'Türkiye Today' }),
      ).resolves.toBeUndefined();
    });
  });

  it('lets only an editor or an administrator write, and leaves no trace of a refusal', async () => {
    expect((await write(played, null, STOP)).statusCode).toBe(401);
    const forbidden = await write(played, member, STOP);
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json()).toEqual({
      error: 'forbidden',
      message: 'This needs the editor or administrator role.',
    });
    expect(
      (await app.inject({ method: 'GET', url: '/admin/fixture-notes', headers: as(member) }))
        .statusCode,
    ).toBe(403);
    expect(await audits()).toEqual([]);
  });

  it('refuses a note without a source, outside the lists, or without a reason, naming what is missing', async () => {
    const cases: [Record<string, unknown>, RegExp][] = [
      [{ ...STOP, source_url: undefined }, /source/i],
      [{ ...STOP, source_url: 'http://www.uefa.com/' }, /https/],
      [{ ...STOP, source_name: '' }, /Name the source/],
      [{ ...STOP, kind: 'abandoned' }, /play_stopped, venue_moved, behind_closed_doors/],
      [{ ...STOP, cause: 'referee' }, /not_stated/],
      [{ ...STOP, minute: 0 }, /minute/],
      [{ ...STOP, minute: 26.5 }, /minute/],
      [{ ...STOP, duration_minutes: '30' }, /minutes/],
      [{ ...STOP, kind: 'venue_moved', cause: 'security' }, /Only a stop/],
      [{ ...STOP, reason: '  ' }, /why/i],
      // Nothing hidden that changes how a name or a reason is drawn: a
      // right-to-left override, a zero-width space, a control character.
      [{ ...STOP, source_name: '\u202EAFEU' }, /hidden or direction/],
      [{ ...STOP, source_name: 'UE\u200BFA' }, /hidden or direction/],
      [{ ...STOP, source_name: 'UEFA\u2066' }, /hidden or direction/],
      [{ ...STOP, source_name: 'UE\nFA' }, /hidden or direction/],
      // The line and paragraph separators break a line as surely as \n does.
      [{ ...STOP, source_name: 'UE\u2028FA' }, /hidden or direction/],
      [{ ...STOP, source_name: 'UEFA\u2029' }, /hidden or direction/],
      [{ ...STOP, reason: 'from UEFA\u2028read today' }, /plain text/],
      [{ ...STOP, reason: 'from UEFA\u2029read today' }, /plain text/],
      // A reason keeps \n alone: no tab, no other control character.
      [{ ...STOP, reason: 'from\tUEFA' }, /plain text/],
      [{ ...STOP, reason: 'from UEFA\u202E' }, /plain text/],
    ];
    for (const [body, said] of cases) {
      const response = await write(played, editor, body);
      expect(response.statusCode, JSON.stringify(body)).toBe(400);
      expect(response.json<{ message: string }>().message).toMatch(said);
    }
    expect((await write(randomUUID(), editor, STOP)).statusCode).toBe(404);
    expect((await write('not-a-match', editor, STOP)).statusCode).toBe(404);
    // A stop is told only of a match that has begun.
    const early = await write(upcoming, editor, STOP);
    expect(early.statusCode).toBe(400);
    expect(early.json<{ message: string }>().message).toContain('scheduled');
    expect(await audits()).toEqual([]);
    expect((await centre(played)).notes).toEqual([]);
  });

  it('writes a sourced stop that the match centre carries, audited, and changes nothing else on the match', async () => {
    const before = await centre(played);
    const response = await write(played, editor, STOP);
    expect(response.statusCode, response.body).toBe(201);
    const { id } = response.json<{ id: string }>();
    const after = await centre(played);
    expect(after.notes).toEqual([
      {
        id,
        kind: 'play_stopped',
        cause: 'crowd_trouble',
        minute: 26,
        duration_minutes: 30,
        source: { name: 'UEFA', url: 'https://www.uefa.com/uefaeuropaleague/news/' },
        noted_at: expect.any(String),
        edited_at: null,
      },
    ]);
    // The result, the status and the feed's stamp are the feed's alone.
    expect(after.fixture).toEqual(before.fixture);
    expect(after.fixture.status).toBe('finished');

    const [row] = await audits();
    expect(row).toEqual({
      action: 'fixture_note.write',
      actor_id: ids.get(editor),
      reason: STOP.reason,
      previous: null,
      next: {
        note_id: id,
        kind: 'play_stopped',
        cause: 'crowd_trouble',
        minute: 26,
        duration_minutes: 30,
        source_name: 'UEFA',
        source_url: STOP.source_url,
      },
    });
  });

  it('edits a note in place, with the note before in the audit row, and refuses an edit that changes nothing', async () => {
    const [note] = (await centre(played)).notes!;
    const url = `/admin/fixtures/${played}/notes/${note!.id}`;
    const edited = { ...STOP, duration_minutes: 20, reason: 'ESPN gives 20 minutes; linking it' };
    expect((await send('PUT', url, member, edited)).statusCode).toBe(403);
    expect((await send('PUT', url, admin, { ...edited, reason: '' })).statusCode).toBe(400);
    const response = await send('PUT', url, admin, edited);
    expect(response.statusCode, response.body).toBe(204);
    const [shown] = (await centre(played)).notes!;
    expect(shown).toMatchObject({
      id: note!.id,
      duration_minutes: 20,
      edited_at: expect.any(String),
    });

    const rows = await audits();
    expect(rows).toHaveLength(2);
    expect(rows[1]).toMatchObject({
      action: 'fixture_note.edit',
      actor_id: ids.get(admin),
      reason: edited.reason,
      previous: { note_id: note!.id, duration_minutes: 30 },
      next: { note_id: note!.id, duration_minutes: 20 },
    });

    const again = await send('PUT', url, admin, edited);
    expect(again.statusCode).toBe(400);
    expect(again.json<{ message: string }>().message).toContain('Nothing differs');
    // Another kind of fact is another note: withdraw this one, write that one.
    const otherKind = await send('PUT', url, admin, {
      ...edited,
      kind: 'behind_closed_doors',
      minute: null,
      duration_minutes: null,
    });
    expect(otherKind.statusCode).toBe(400);
    expect(otherKind.json<{ message: string }>().message).toMatch(
      /play_stopped.*Withdraw it and write a new note/,
    );
    // A note is edited only on its own match.
    const moved = { ...edited, kind: 'venue_moved', minute: null, duration_minutes: null };
    expect(
      (await send('PUT', `/admin/fixtures/${upcoming}/notes/${note!.id}`, admin, moved)).statusCode,
    ).toBe(404);
    expect(await audits()).toHaveLength(2);
  });

  it('takes notes of a ground moved and an empty stand before kick-off, up to the limit', async () => {
    for (const kind of ['venue_moved', 'behind_closed_doors']) {
      const response = await write(upcoming, editor, {
        kind,
        cause: 'security',
        // A Persian name keeps its zero-width non-joiner; a reason may break lines.
        source_name: kind === 'venue_moved' ? 'UEFA' : 'ورزش\u200Cسه',
        source_url: 'https://www.uefa.com/news/moved',
        // A form's textarea sends \r\n: kept as \n.
        reason:
          kind === 'venue_moved'
            ? 'UEFA notice\r\nread on 2026-11-29'
            : 'UEFA notice\nread on 2026-11-29',
      });
      expect(response.statusCode, response.body).toBe(201);
    }
    const noticed = (await audits()).filter((row) => row.reason.startsWith('UEFA notice'));
    expect(noticed.map((row) => row.reason)).toEqual([
      'UEFA notice\nread on 2026-11-29',
      'UEFA notice\nread on 2026-11-29',
    ]);
    expect((await centre(upcoming)).notes?.map((n) => n.kind)).toEqual([
      'venue_moved',
      'behind_closed_doors',
    ]);
    for (let n = 2; n < FIXTURE_NOTE_LIMIT; n += 1)
      expect(
        (
          await write(upcoming, editor, {
            ...STOP,
            kind: 'venue_moved',
            minute: null,
            duration_minutes: null,
          })
        ).statusCode,
      ).toBe(201);
    const full = await write(upcoming, editor, {
      ...STOP,
      kind: 'behind_closed_doors',
      minute: undefined,
      duration_minutes: undefined,
    });
    expect(full.statusCode).toBe(400);
    expect(full.json<{ message: string }>().message).toContain('Withdraw one');
  });

  it('withdraws a note with a reason, audited; it leaves the page and cannot be withdrawn or edited again', async () => {
    const [note] = (await centre(played)).notes!;
    const url = `/admin/fixtures/${played}/notes/${note!.id}/withdraw`;
    expect((await send('POST', url, editor, {})).statusCode).toBe(400);
    expect((await send('POST', url, member, { reason: 'wrong' })).statusCode).toBe(403);
    expect((await send('POST', url, editor, { reason: 'Wrong match' })).statusCode).toBe(204);
    expect((await centre(played)).notes).toEqual([]);
    expect((await send('POST', url, editor, { reason: 'Again' })).statusCode).toBe(404);
    expect(
      (
        await send('PUT', `/admin/fixtures/${played}/notes/${note!.id}`, editor, {
          ...STOP,
          minute: 27,
        })
      ).statusCode,
    ).toBe(404);

    const last = (await audits()).find((row) => row.action === 'fixture_note.withdraw');
    expect(last).toMatchObject({
      actor_id: ids.get(editor),
      reason: 'Wrong match',
      previous: { note_id: note!.id, kind: 'play_stopped', duration_minutes: 20 },
      next: { note_id: note!.id, withdrawn: true },
    });
    const { rows } = await pool.query<{ withdrawn_by: string; withdraw_reason: string }>(
      `SELECT withdrawn_by, withdraw_reason FROM fixture_note WHERE id = $1`,
      [note!.id],
    );
    expect(rows[0]).toEqual({ withdrawn_by: ids.get(editor), withdraw_reason: 'Wrong match' });
  });

  it('lists the notes shown for an editor, and the withdrawn ones apart, newest first', async () => {
    const list = async (query: string) => {
      const response = await app.inject({
        method: 'GET',
        url: `/admin/fixture-notes${query}`,
        headers: as(editor),
      });
      expect(response.statusCode).toBe(200);
      const body = response.json<FixtureNoteListResponse>();
      return { ...body, ours: body.notes.filter((n) => fixtures.includes(n.fixture_id)) };
    };

    // By default the notes in force only: a withdrawn one never takes their room.
    const shown = await list('?limit=200');
    expect(shown.state).toBe('shown');
    expect(shown.notes.every((n) => n.state === 'shown')).toBe(true);
    expect(shown.ours).toHaveLength(FIXTURE_NOTE_LIMIT);
    expect(shown.ours.every((n) => n.fixture_id === upcoming)).toBe(true);
    const times = shown.notes.map((n) => Date.parse(n.noted_at));
    expect(times).toEqual([...times].sort((a, b) => b - a));

    const withdrawn = await list('?state=withdrawn&limit=200');
    expect(withdrawn.state).toBe('withdrawn');
    expect(withdrawn.notes.every((n) => n.state === 'withdrawn')).toBe(true);
    expect(withdrawn.ours).toHaveLength(1);
    expect(withdrawn.ours[0]).toMatchObject({
      fixture_id: played,
      noted_by: editor,
      edited_by: admin,
      withdrawn_by: editor,
      withdraw_reason: 'Wrong match',
      home: `Note 0${RUN}`,
    });

    // A cut list says so.
    const one = await list('?limit=1');
    expect(one.notes).toHaveLength(1);
    expect(one.more).toBe(true);
  });
});
