import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import { SOCIAL_VIDEO_EXAMPLES, SOCIAL_VIDEO_EXAMPLE_RESULT } from '@fmip/contracts/console';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { withTriggersOff } from '../../testing/cleanup';
import { CONSOLE_OPTIONS } from '../agents-console/agents-console.controller';
import { MODEL_CLIENT, ModelClient } from '../forecast/forecast.service';
import { consoleTokenText } from '../agents-console/internal/console-rules';
import { PostgresConsoleStore } from '../agents-console/internal/console-store';
import {
  DEFAULT_IDENTITY_OPTIONS,
  IDENTITY_OPTIONS,
  hashToken,
  newToken,
} from '../identity/identity.service';
import { CaptureMailer, MAILER } from '../identity/internal/mailer';
import { PostgresSocialPostStore } from './internal/social-post-store';
import { StandInVideoRenderer } from './internal/stand-in-video-renderer';
import { VIDEO_FILE_KEPT_MS } from './internal/video-facts';
import { SocialPublishingModule } from './social-publishing.module';
import { SocialPublishingService } from './social-publishing.service';
import { SOCIAL_VIDEO_DIR, byteRange } from './social-video.controller';
import { VIDEO_RENDERER } from './video-renderer.port';

/**
 * T-1942 against the real schema and real files (D-454 point 10): a clip's
 * MP4 and poster are public by the clip's random id only from its post's
 * approval until the file is deleted, with byte ranges and `no-store`; the
 * MP4 goes 30 days after its post was final, the row keeps its hash, and a
 * new render of the row brings the same bytes back.
 *
 * The rows are written with the triggers off (a clip and a post are otherwise
 * never deleted, and their states only reachable through the stores) and
 * removed the same way; the files live in a directory of this run's own.
 *
 * Other specs run beside this one with clocks of their own (2045, 2046), and
 * the job's expiry and this file's sweep go by the clock they are given, over
 * every row. So these posts never expire (2200), and everything here ended in
 * 1990 and is swept a month later: no other spec's clip is due by then.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const PL_2025 = '00000000-0000-4000-8000-000000000302';
const REGULAR_SEASON = '00000000-0000-4000-8000-000000000401';
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const N = Number.parseInt(RUN, 36);
// A published post's slot, on a London day of its own per run.
const CLAIMED_AT = `${2100 + (N % 50)}-0${(N % 9) + 1}-1${N % 10}T12:00:00.000Z`;
const ENDED = '1990-01-01T12:00:00.000Z';
const SWEEP = new Date(Date.parse(ENDED) + VIDEO_FILE_KEPT_MS + 60_000);

const BYTES = Buffer.from(Array.from({ length: 1000 }, (_, i) => i % 251));
const SHA = createHash('sha256').update(BYTES).digest('hex');
const POSTER = Buffer.from('not really a png, but bytes all the same');
const CONSOLE_SECRET = 'social-files-secret-'.repeat(3);

describe('a Range header for one file', () => {
  it('reads a first part, an open end and a suffix', () => {
    expect(byteRange('bytes=0-99', 1000)).toEqual({ kind: 'part', start: 0, end: 99 });
    expect(byteRange('bytes=900-', 1000)).toEqual({ kind: 'part', start: 900, end: 999 });
    expect(byteRange('bytes=-50', 1000)).toEqual({ kind: 'part', start: 950, end: 999 });
    expect(byteRange('bytes=-5000', 1000)).toEqual({ kind: 'part', start: 0, end: 999 });
    expect(byteRange('bytes=990-5000', 1000)).toEqual({ kind: 'part', start: 990, end: 999 });
  });

  it('answers the whole file for no header, several ranges, another unit or nonsense', () => {
    for (const header of [undefined, 'bytes=0-10,20-30', 'items=0-5', 'bytes=-', 'bytes=9-3', 'x'])
      expect(byteRange(header, 1000)).toEqual({ kind: 'whole' });
  });

  it('cannot satisfy a range past the end, or the last zero bytes', () => {
    expect(byteRange('bytes=1000-', 1000)).toEqual({ kind: 'unsatisfiable' });
    expect(byteRange('bytes=2000-3000', 1000)).toEqual({ kind: 'unsatisfiable' });
    expect(byteRange('bytes=-0', 1000)).toEqual({ kind: 'unsatisfiable' });
  });
});

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')(
  'the social videos’ files',
  () => {
    let app: NestFastifyApplication;
    let pool: Pool;
    let social: SocialPublishingService;
    let posts: PostgresSocialPostStore;
    let dir = '';
    let cookie = '';
    const person = { id: randomUUID(), name: `sv_${RUN}` };
    const renderer = new StandInVideoRenderer(() => Promise.resolve(0));
    const fixtures = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    // Each clip with the state of the post that carries it (`none`: no post at all).
    const clips = {
      pending_approval: randomUUID(),
      approved: randomUUID(),
      published: randomUUID(),
      rejected: randomUUID(),
      expired: randomUUID(),
      superseded: randomUUID(),
      recent: randomUUID(),
      none: randomUUID(),
    };
    type Carried = keyof typeof clips;
    const place: Record<Carried, [number, '9:16' | '4:5']> = {
      pending_approval: [0, '9:16'],
      approved: [0, '4:5'],
      published: [1, '4:5'],
      rejected: [1, '9:16'],
      expired: [2, '9:16'],
      superseded: [2, '4:5'],
      recent: [3, '9:16'],
      none: [3, '4:5'],
    };
    const file = (id: string, name: 'mp4' | 'png'): string => join(dir, `${id}.${name}`);
    const get = (id: string, name: 'video.mp4' | 'poster.png', range?: string) =>
      app.inject({
        method: 'GET',
        url: `/social-videos/${id}/${name}`,
        headers: range === undefined ? {} : { range },
      });
    const row = async (id: string) =>
      (
        await pool.query<{ sha256: string; file_deleted_at: Date | null }>(
          `SELECT sha256, file_deleted_at FROM social_video WHERE id = $1`,
          [id],
        )
      ).rows[0]!;

    beforeAll(async () => {
      dir = await mkdtemp(join(tmpdir(), 'fmip-social-videos-'));
      pool = new Pool({ connectionString: DATABASE_URL });
      await withTriggersOff(pool, async (db) => {
        for (const id of fixtures) {
          await db.query(
            `INSERT INTO fixture (id, season_id, stage_id, round, kickoff_at, status)
             VALUES ($1, $2, $3, 'Matchday', now() - interval '3 hours', 'finished')`,
            [id, PL_2025, REGULAR_SEASON],
          );
        }
        const extra: Record<Exclude<Carried, 'none'>, Record<string, string | null>> = {
          pending_approval: {},
          approved: { approved_by_name: 'automation', approved_at: ENDED },
          published: {
            approved_by_name: 'automation',
            approved_at: ENDED,
            post_day: CLAIMED_AT.slice(0, 10),
            slot: '4',
            claimed_at: CLAIMED_AT,
            provider_ref: `t1942-${RUN}`,
            published_at: CLAIMED_AT,
          },
          rejected: {
            decided_by: randomUUID(),
            decided_by_name: 'Teammate',
            decided_at: ENDED,
            decided_reason: 'test',
          },
          expired: {},
          superseded: {},
          // Published too, but only ten days before the sweep.
          recent: {
            approved_by_name: 'automation',
            approved_at: ENDED,
            post_day: CLAIMED_AT.slice(0, 10),
            slot: '3',
            claimed_at: CLAIMED_AT,
            provider_ref: `t1942r-${RUN}`,
            published_at: CLAIMED_AT,
          },
        };
        for (const [carried, id] of Object.entries(clips) as [Carried, string][]) {
          const [at, aspect] = place[carried];
          const fixture = fixtures[at]!;
          await db.query(
            `INSERT INTO social_video (id, format, subject, fixture_id, aspect, template_version, facts,
                                       props, script, state, sha256, bytes, duration_ms,
                                       renderer_versions, started_at, finished_at)
             VALUES ($1, 'full-time-result', 'fixture', $2, $3, 'full-time-result@1', '{}', $4,
                     '{"variant": "fixed", "scenes": ["score"], "emphasis": null, "caption": "Full time"}',
                     'rendered', $5, $6, 15000, $7, $8, $8)`,
            [
              id,
              fixture,
              aspect,
              JSON.stringify({ ...SOCIAL_VIDEO_EXAMPLES['full-time-result'], fixture_id: fixture }),
              SHA,
              BYTES.length,
              JSON.stringify(SOCIAL_VIDEO_EXAMPLE_RESULT.versions),
              ENDED,
            ],
          );
          await writeFile(file(id, 'mp4'), BYTES);
          await writeFile(file(id, 'png'), POSTER);
          if (carried === 'none') continue;
          const state = carried === 'recent' ? 'published' : carried;
          const more = extra[carried];
          const columns = Object.keys(more);
          await db.query(
            `INSERT INTO social_post (fixture_id, kind, network, state, template_version, body, payload,
                                      inputs, gates, expires_at, video_id, updated_at
                                      ${columns.map((c) => `, ${c}`).join('')})
             VALUES ($1, 'video_full_time_result', $2, $3, 'video_full_time_result@1', 'Full time',
                     '{}', '{}', '{}', TIMESTAMPTZ '2200-01-01', $4, $5
                     ${columns.map((_, i) => `, $${i + 6}`).join('')})`,
            [
              fixture,
              aspect === '9:16' ? 'instagram' : 'x',
              state,
              id,
              carried === 'recent'
                ? new Date(SWEEP.getTime() - 10 * 24 * 60 * 60 * 1000).toISOString()
                : ENDED,
              ...Object.values(more),
            ],
          );
        }
      });

      const moduleRef = await Test.createTestingModule({
        imports: [DatabaseModule, SocialPublishingModule],
      })
        .overrideProvider(MAILER)
        .useValue(new CaptureMailer())
        .overrideProvider(IDENTITY_OPTIONS)
        .useValue({
          ...DEFAULT_IDENTITY_OPTIONS,
          sessionSecret: 'test-secret-'.repeat(4),
          webBaseUrl: 'http://web.test',
          cookieSecure: false,
        })
        .overrideProvider(CONSOLE_OPTIONS)
        .useValue({ secret: CONSOLE_SECRET, cookieSecure: false })
        .overrideProvider(MODEL_CLIENT)
        .useValue(
          new ModelClient({
            baseUrl: 'http://model.test',
            fetchImpl: () => Promise.reject(new Error('unused')),
          }),
        )
        .overrideProvider(VIDEO_RENDERER)
        .useValue(renderer)
        .overrideProvider(SOCIAL_VIDEO_DIR)
        .useValue(dir)
        .compile();
      app = moduleRef.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
      await app.init();
      await app.getHttpAdapter().getInstance().ready();
      social = moduleRef.get(SocialPublishingService);
      posts = moduleRef.get(PostgresSocialPostStore);
      // A console person with a session, for the preview (T-1940).
      await pool.query(
        `INSERT INTO console_user (id, username, display_name, password_hash) VALUES ($1, $2, 'Previewer', 'h')`,
        [person.id, person.name],
      );
      const token = newToken();
      await moduleRef
        .get(PostgresConsoleStore)
        .createSession(person.id, hashToken(consoleTokenText(token), CONSOLE_SECRET));
      cookie = `fmip_console=${token}`;
    });

    afterAll(async () => {
      if (pool === undefined) return;
      const ids = Object.values(clips);
      await withTriggersOff(pool, async (db) => {
        const drafted = await db.query<{ id: string }>(
          `SELECT id::text FROM social_post WHERE fixture_id = ANY($1::uuid[])`,
          [fixtures],
        );
        await db.query(
          `DELETE FROM console_audit WHERE target_id = ANY($1::text[]) OR actor_id = $2`,
          [[...ids, ...drafted.rows.map((r) => r.id)], person.id],
        );
        await db.query(`DELETE FROM social_post WHERE fixture_id = ANY($1::uuid[])`, [fixtures]);
        await db.query(`DELETE FROM social_video WHERE id = ANY($1::uuid[])`, [ids]);
        await db.query(`DELETE FROM fixture WHERE id = ANY($1::uuid[])`, [fixtures]);
      });
      await pool.query(`DELETE FROM console_user WHERE id = $1`, [person.id]);
      await pool.end();
      await app?.close();
      await rm(dir, { recursive: true, force: true });
    });

    it('answers the same 404 before approval, for an ended post, with no post, and for no clip at all', async () => {
      const refused = [
        'not-a-uuid',
        randomUUID(),
        clips.pending_approval,
        clips.rejected,
        clips.expired,
        clips.superseded,
        clips.none,
      ];
      for (const id of refused) {
        for (const name of ['video.mp4', 'poster.png'] as const) {
          const answer = await get(id, name);
          expect(answer.statusCode, `${id} ${name}`).toBe(404);
          expect(answer.json()).toEqual({ error: 'not_found', message: 'No such video.' });
          expect(answer.headers['cache-control']).toBe('no-store');
        }
      }
      // Nothing under the worker's unfinished directory has an address.
      expect((await app.inject({ url: `/social-videos/.partial/video.mp4` })).statusCode).toBe(404);
    });

    it('serves an approved post’s clip and poster whole, never to be stored or indexed', async () => {
      for (const id of [clips.approved, clips.published]) {
        const video = await get(id, 'video.mp4');
        expect(video.statusCode).toBe(200);
        expect(video.rawPayload.equals(BYTES)).toBe(true);
        expect(video.headers).toMatchObject({
          'content-type': 'video/mp4',
          'content-length': '1000',
          'accept-ranges': 'bytes',
          'cache-control': 'no-store',
          'x-robots-tag': 'noindex',
          'x-content-type-options': 'nosniff',
        });
        const poster = await get(id, 'poster.png');
        expect(poster.statusCode).toBe(200);
        expect(poster.rawPayload.equals(POSTER)).toBe(true);
        expect(poster.headers['content-type']).toBe('image/png');
        expect(poster.headers['cache-control']).toBe('no-store');
      }
      // The id is read whatever its case.
      expect((await get(clips.approved.toUpperCase(), 'video.mp4')).statusCode).toBe(200);
    });

    it('answers a Range request with 206 and the right bytes', async () => {
      const cases: [string, number, number][] = [
        ['bytes=0-99', 0, 99],
        ['bytes=100-100', 100, 100],
        ['bytes=900-', 900, 999],
        ['bytes=-50', 950, 999],
        ['bytes=990-5000', 990, 999],
      ];
      for (const [range, start, end] of cases) {
        const part = await get(clips.approved, 'video.mp4', range);
        expect(part.statusCode, range).toBe(206);
        expect(part.headers['content-range']).toBe(`bytes ${start}-${end}/1000`);
        expect(part.headers['content-length']).toBe(String(end - start + 1));
        expect(part.rawPayload.equals(BYTES.subarray(start, end + 1))).toBe(true);
        expect(part.headers['cache-control']).toBe('no-store');
      }
      const past = await get(clips.approved, 'video.mp4', 'bytes=1000-');
      expect(past.statusCode).toBe(416);
      expect(past.headers['content-range']).toBe('bytes */1000');
      // Several ranges are answered with the whole file.
      const several = await get(clips.approved, 'video.mp4', 'bytes=0-10,20-30');
      expect(several.statusCode).toBe(200);
      expect(several.rawPayload.equals(BYTES)).toBe(true);
    });

    it('serves a clip to a console session before its post is approved, and refuses a signed-out request (T-1940)', async () => {
      const preview = (
        id: string,
        name: 'video.mp4' | 'poster.png',
        headers: Record<string, string>,
      ) => app.inject({ method: 'GET', url: `/console/social/videos/${id}/${name}`, headers });
      // Signed out: 401 on both files, whatever the clip.
      for (const id of [clips.pending_approval, clips.approved, randomUUID()]) {
        for (const name of ['video.mp4', 'poster.png'] as const) {
          const answer = await preview(id, name, {});
          expect(answer.statusCode, `${id} ${name}`).toBe(401);
          expect(answer.headers['cache-control']).toBe('private, no-store');
        }
      }
      // Signed in: the clip a person is deciding on, which the public address still refuses.
      expect((await get(clips.pending_approval, 'video.mp4')).statusCode).toBe(404);
      const video = await preview(clips.pending_approval, 'video.mp4', { cookie });
      expect(video.statusCode).toBe(200);
      expect(video.rawPayload.equals(BYTES)).toBe(true);
      expect(video.headers).toMatchObject({
        'content-type': 'video/mp4',
        'accept-ranges': 'bytes',
        'cache-control': 'private, no-store',
        'x-robots-tag': 'noindex',
      });
      const part = await preview(clips.pending_approval, 'video.mp4', {
        cookie,
        range: 'bytes=10-19',
      });
      expect(part.statusCode).toBe(206);
      expect(part.rawPayload.equals(BYTES.subarray(10, 20))).toBe(true);
      expect(part.headers['cache-control']).toBe('private, no-store');
      const poster = await preview(clips.rejected, 'poster.png', { cookie });
      expect(poster.statusCode).toBe(200);
      expect(poster.rawPayload.equals(POSTER)).toBe(true);
      // No such clip, or not an id: 404 for a console person too.
      expect((await preview(randomUUID(), 'video.mp4', { cookie })).statusCode).toBe(404);
      expect((await preview('.partial', 'video.mp4', { cookie })).statusCode).toBe(404);
    });

    it('lets only the owner set a video kind’s level, and knows the video kinds', async () => {
      const level = (kind: string, headers: Record<string, string>) =>
        app.inject({
          method: 'POST',
          url: `/console/social/levels/${kind}`,
          headers,
          payload: { level: 'automatic', reason: 'fourteen clean clips' },
        });
      expect((await level('video_full_time_result', {})).statusCode).toBe(401);
      // This console person is not the owner: refused before anything else.
      expect((await level('video_full_time_result', { cookie })).statusCode).toBe(403);
    });

    it('deletes the MP4 30 days after its post was final: the row keeps the hash, the poster stays', async () => {
      // A day short of thirty: nothing is due.
      const early = new Date(SWEEP.getTime() - 2 * 24 * 60 * 60 * 1000);
      expect(await social.sweepVideoFiles(early)).toBe(0);
      expect(existsSync(file(clips.published, 'mp4'))).toBe(true);

      // Every clip whose posts all ended thirty days ago, and the one no post ever carried.
      expect(await social.sweepVideoFiles(SWEEP)).toBe(5);
      for (const gone of ['published', 'rejected', 'expired', 'superseded', 'none'] as const) {
        expect(existsSync(file(clips[gone], 'mp4')), gone).toBe(false);
        expect(existsSync(file(clips[gone], 'png')), gone).toBe(true);
        const kept = await row(clips[gone]);
        expect(kept.sha256).toBe(SHA);
        expect(kept.file_deleted_at?.toISOString()).toBe(SWEEP.toISOString());
      }
      // A post still in play, and one final for ten days, keep their files.
      for (const kept of ['pending_approval', 'approved', 'recent'] as const) {
        expect(existsSync(file(clips[kept], 'mp4')), kept).toBe(true);
        expect((await row(clips[kept])).file_deleted_at).toBeNull();
      }
      // The published post's MP4 is no longer served; its poster still is.
      expect((await get(clips.published, 'video.mp4')).statusCode).toBe(404);
      expect((await get(clips.published, 'poster.png')).statusCode).toBe(200);
      expect((await get(clips.recent, 'video.mp4')).statusCode).toBe(200);

      const audit = await pool.query<{ action: string; actor_name: string }>(
        `SELECT action, actor_name FROM console_audit WHERE target_id = $1`,
        [clips.published],
      );
      expect(audit.rows).toEqual([
        { action: 'social.video_file_delete', actor_name: 'automation' },
      ]);
      // Run again: nothing is deleted twice.
      expect(await social.sweepVideoFiles(SWEEP)).toBe(0);
    });

    it('brings the file back when a new render of the row gives the same bytes, and only then', async () => {
      const id = clips.published;
      expect(await social.settleRenderAgain(id, SWEEP)).toBe('not_asked');
      expect(await social.renderAgain(id, SWEEP)).toBe(true);
      // The job is the stored row: the same composition, aspect and props as the first render.
      const stored = (
        await pool.query<{ props: unknown; format: string; aspect: string }>(
          `SELECT props, format, aspect FROM social_video WHERE id = $1`,
          [id],
        )
      ).rows[0]!;
      expect(renderer.started).toEqual([
        { videoId: id, composition: stored.format, aspect: stored.aspect, props: stored.props },
      ]);
      expect(await social.settleRenderAgain(id, SWEEP)).toBe('pending');

      await writeFile(file(id, 'mp4'), BYTES); // the worker's file
      renderer.finish(id, { ...SOCIAL_VIDEO_EXAMPLE_RESULT, sha256: SHA, bytes: BYTES.length });
      expect(await social.settleRenderAgain(id, SWEEP)).toBe('restored');
      expect(await row(id)).toEqual({ sha256: SHA, file_deleted_at: null });
      const again = await get(id, 'video.mp4');
      expect(again.statusCode).toBe(200);
      expect(createHash('sha256').update(again.rawPayload).digest('hex')).toBe(SHA);
      // A clip whose file is there is not rendered again.
      expect(await social.renderAgain(id, SWEEP)).toBe(false);

      // Other bytes are not the stored clip: the new file is removed and the row stays deleted.
      const other = clips.rejected;
      expect(await social.renderAgain(other, SWEEP)).toBe(true);
      await writeFile(file(other, 'mp4'), Buffer.from('another encoder'));
      renderer.finish(other, { ...SOCIAL_VIDEO_EXAMPLE_RESULT, sha256: 'f'.repeat(64) });
      expect(await social.settleRenderAgain(other, SWEEP)).toBe('different');
      expect(existsSync(file(other, 'mp4'))).toBe(false);
      expect((await row(other)).file_deleted_at).not.toBeNull();
    });

    it('keeps the clip on a post whose caption a person edits (T-1940)', async () => {
      const before = (
        await pool.query<{ id: string }>(
          `SELECT id FROM social_post WHERE video_id = $1 AND state = 'pending_approval'`,
          [clips.pending_approval],
        )
      ).rows[0]!;
      const edited = await posts.edit(before.id, person, 'Full time, in other words', 'wording');
      expect(edited.ok).toBe(true);
      const rows = (
        await pool.query<{
          id: string;
          state: string;
          kind: string;
          body: string;
          edited_from: string | null;
        }>(
          `SELECT id, state, kind, body, edited_from FROM social_post WHERE video_id = $1 ORDER BY created_at`,
          [clips.pending_approval],
        )
      ).rows;
      expect(rows.map((r) => [r.state, r.kind, r.body])).toEqual([
        ['rejected', 'video_full_time_result', 'Full time'],
        ['pending_approval', 'video_full_time_result', 'Full time, in other words'],
      ]);
      expect(rows[1]!.edited_from).toBe(before.id);
      // The clip itself is as it was: an edit changes the post's words only.
      expect((await row(clips.pending_approval)).sha256).toBe(SHA);
    });
  },
);
