import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import { Test } from '@nestjs/testing';
import type {
  ApiError,
  CompetitorComparisonsResponse,
  CompetitorMade,
  CompetitorNotesResponse,
  CompetitorPageResponse,
  CompetitorPicturesResponse,
  CompetitorsResponse,
} from '@fmip/contracts';
import { COMPETITOR_STORAGE_MAX_BYTES } from '@fmip/contracts/console';
import { Pool } from 'pg';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DatabaseModule } from '../../database/database.module';
import { PictureFiles } from '../../pictures/files';
import { IMAGE_REFUSALS } from '../../pictures/upload';
import { withTriggersOff } from '../../testing/cleanup';
import { CONSOLE_OPTIONS } from '../agents-console/agents-console.controller';
import { ConsoleSessions } from '../agents-console/console-sessions.service';
import { CompetitorsModule } from './competitors.module';
import { addDays } from './internal/competitor-rules';
import { REFUSED } from './internal/competitor-writes';
import { CompetitorExpiry } from './internal/expiry';
import { COMPETITOR_PICTURE_FILES } from './internal/picture-files';

/**
 * T-2372 to T-2374 against the real schema: every route refuses without a
 * console session; every change is audited with what was there before; a
 * picture is drawn anew, private, counted, and gone from the page and the
 * disk on its day or when a person takes it away.
 */
const DATABASE_URL = process.env.DATABASE_URL;
const RUN = `${Date.now().toString(36)}${process.pid.toString(36)}`.slice(-8);
const PERSON = { id: randomUUID(), username: `cr_${RUN}`, display_name: 'Rival Spec' };
const TODAY = new Date().toISOString().slice(0, 10);

describe.skipIf(DATABASE_URL === undefined || DATABASE_URL === '')('console competitors', () => {
  let app: NestFastifyApplication;
  let pool: Pool;
  let root: string;
  let signedIn = true;
  let competitor: string;
  let page: string;
  let shade = 0;

  const call = async <T>(
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    path: string,
    payload?: Record<string, unknown>,
  ): Promise<{ status: number; body: T; raw: string }> => {
    const answer = await app.inject({
      method,
      url: `/console/${path}`,
      ...(payload === undefined ? {} : { payload }),
    });
    return { status: answer.statusCode, body: answer.json<T>(), raw: answer.body };
  };
  const made = async (path: string, payload: Record<string, unknown>): Promise<string> => {
    const answer = await call<CompetitorMade>('POST', path, payload);
    expect(answer.status, answer.raw).toBe(201);
    return answer.body.id;
  };
  /** A picture no other test sent: its colour is its own. */
  const png = (width = 1080, height = 2000): Promise<Buffer> => {
    shade += 1;
    return sharp({
      create: {
        width,
        height,
        channels: 3,
        background: { r: (shade * 40) % 256, g: 40 * (shade % 7), b: 140 },
      },
    })
      .png()
      .toBuffer();
  };
  const upload = (
    pageId: string,
    bytes: Buffer,
    query: Record<string, string> = {},
    type = 'application/octet-stream',
  ) =>
    app.inject({
      method: 'POST',
      url: `/console/competitor-pages/${pageId}/pictures?${new URLSearchParams({
        device: 'phone',
        seen_on: TODAY,
        note: 'The first screen',
        ...query,
      }).toString()}`,
      headers: { 'content-type': type },
      payload: bytes,
    });
  const added = async (pageId = page, query: Record<string, string> = {}): Promise<string> => {
    const answer = await upload(pageId, await png(), query);
    expect(answer.statusCode, answer.body).toBe(201);
    return answer.json<CompetitorMade>().id;
  };
  const audits = async (target: string) =>
    (
      await pool.query<{ action: string; reason: string; previous: unknown; next: unknown }>(
        `SELECT action, reason, previous, next FROM console_audit
          WHERE target_id = $1 ORDER BY created_at, id`,
        [target],
      )
    ).rows;
  const requestsMade = async (): Promise<number> =>
    (
      await pool.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM console_request WHERE created_by = $1`,
        [PERSON.id],
      )
    ).rows[0]!.n;
  const pageOf = async (id: string) =>
    (await call<CompetitorPageResponse>('GET', `competitor-pages/${id}`)).body;

  beforeAll(async () => {
    pool = new Pool({ connectionString: DATABASE_URL });
    root = mkdtempSync(join(tmpdir(), 'fmip-competitors-'));
    const module = await Test.createTestingModule({ imports: [DatabaseModule, CompetitorsModule] })
      .overrideProvider(CONSOLE_OPTIONS)
      .useValue({ secret: 'console-competitors-'.repeat(3), cookieSecure: false })
      .overrideProvider(ConsoleSessions)
      .useValue({ person: async () => (signedIn ? PERSON : null) })
      .overrideProvider(COMPETITOR_PICTURE_FILES)
      .useValue(new PictureFiles(root, 'pictures'))
      .compile();
    app = module.createNestApplication<NestFastifyApplication>(new FastifyAdapter());
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
    await pool.query(
      `INSERT INTO console_user (id, username, display_name, password_hash) VALUES ($1, $2, $3, 'x')`,
      [PERSON.id, PERSON.username, PERSON.display_name],
    );
    competitor = await made('competitors', { name: `Rival ${RUN}`, field: 'scores' });
    page = await made(`competitors/${competitor}/pages`, {
      url: `https://rival-${RUN.replaceAll('_', '')}.com/`,
      topic: 'home',
    });
  });
  beforeEach(async () => {
    signedIn = true;
    // Each test has its own hour's room.
    await clearAudit();
  });
  /** The rows the ceilings count, moved out of this hour. */
  async function clearAudit(): Promise<void> {
    await withTriggersOff(pool, async (client) => {
      await client.query(
        `UPDATE console_audit SET created_at = created_at - interval '1 day'
          WHERE actor_id = $1 AND created_at >= date_trunc('hour', now())`,
        [PERSON.id],
      );
    });
  }
  afterAll(async () => {
    await withTriggersOff(pool, async (client) => {
      await client.query(`DELETE FROM competitor_comparison WHERE created_by = $1`, [PERSON.id]);
      await client.query(`DELETE FROM competitor_note WHERE written_by = $1`, [PERSON.id]);
      await client.query(`DELETE FROM competitor_picture WHERE added_by = $1`, [PERSON.id]);
      await client.query(`DELETE FROM competitor_page WHERE created_by = $1`, [PERSON.id]);
      await client.query(`DELETE FROM competitor WHERE created_by = $1`, [PERSON.id]);
      await client.query(`DELETE FROM console_request_event WHERE actor_id = $1`, [PERSON.id]);
      await client.query(`DELETE FROM console_request WHERE created_by = $1`, [PERSON.id]);
      await client.query(`DELETE FROM console_audit WHERE actor_id = $1`, [PERSON.id]);
      await client.query(`DELETE FROM console_user WHERE id = $1`, [PERSON.id]);
    });
    await app?.close();
    await pool.end();
    rmSync(root, { recursive: true, force: true });
  });

  it('answers nobody without a console session, whatever is asked', async () => {
    const picture = await added();
    signedIn = false;
    const id = randomUUID();
    for (const [method, path] of [
      ['GET', 'competitors'],
      ['POST', 'competitors'],
      ['PATCH', `competitors/${competitor}`],
      ['POST', `competitors/${competitor}/pages`],
      ['GET', `competitor-pages/${page}`],
      ['PATCH', `competitor-pages/${page}`],
      ['POST', `competitor-pages/${page}/ask`],
      ['GET', `competitor-pictures?ids=${picture}`],
      ['GET', `competitor-pictures/${picture}/file`],
      ['GET', `competitor-pictures/${picture}/thumb`],
      ['POST', `competitor-pictures/${picture}/remove`],
      ['POST', `competitor-pictures/${picture}/notes`],
      ['GET', 'competitor-notes'],
      ['POST', `competitor-notes/${id}/request`],
      ['DELETE', `competitor-notes/${id}`],
      ['GET', 'competitor-comparisons'],
      ['POST', 'competitor-comparisons'],
      ['PATCH', `competitor-comparisons/${id}`],
      ['DELETE', `competitor-comparisons/${id}`],
    ] as const) {
      const answer = await call<ApiError>(method, path, method === 'GET' ? undefined : {});
      expect([answer.status, answer.body.error], `${method} ${path}`).toEqual([
        401,
        'unauthenticated',
      ]);
    }
    expect((await upload(page, await png())).statusCode).toBe(401);
  });

  it('lists the competitors with their pages, ours first, each saying what it holds', async () => {
    const { body } = await call<CompetitorsResponse>('GET', 'competitors');
    expect(body.competitors[0]!.is_us).toBe(true);
    const mine = body.competitors.find((one) => one.id === competitor)!;
    expect(mine).toMatchObject({ name: `Rival ${RUN}`, field: 'scores', archived: false });
    expect(mine.pages.map((one) => one.id)).toEqual([page]);
    expect(body.storage.limit).toBe(1024 ** 3);
    // Every account may hold a picture (D-663); none of X's has one here.
    const accounts = body.competitors.flatMap((one) => one.pages).filter((one) => one.kind === 'x');
    expect(accounts.length).toBeGreaterThan(5);
    expect(accounts.every((one) => one.coverage !== 'limited')).toBe(true);
  });

  it('adds and changes a competitor and a page, and writes down what was there', async () => {
    const id = await made('competitors', {
      name: `Second ${RUN}`,
      field: 'media',
      summary: 'Before',
    });
    expect(
      (await call('PATCH', `competitors/${id}`, { summary: 'After', main: true })).status,
    ).toBe(200);
    expect(await audits(id)).toMatchObject([
      { action: 'competitor.added', previous: null },
      {
        action: 'competitor.changed',
        previous: { summary: 'Before', main: false },
        next: { summary: 'After', main: true },
      },
    ]);
    const twin = await call<ApiError>('POST', 'competitors', {
      name: `SECOND ${RUN}`,
      field: 'media',
    });
    expect([twin.status, twin.body.message]).toEqual([409, REFUSED.nameTaken]);
    // One put away gives its name back.
    await call('PATCH', `competitors/${id}`, { archived: true });
    await made('competitors', { name: `Second ${RUN}`, field: 'media' });

    const url = `https://rival-${RUN}.com/`;
    const again = await call<ApiError>('POST', `competitors/${competitor}/pages`, {
      url,
      topic: 'home',
    });
    expect([again.status, again.body.message]).toEqual([409, REFUSED.addressTaken]);
    const account = await made(`competitors/${competitor}/pages`, {
      url: `https://x.com/r_${RUN}`,
      topic: 'account',
    });
    expect((await pageOf(account)).page).toMatchObject({ kind: 'x', mode: 'by_hand' });
    // A page set to a link alone says so.
    await call('PATCH', `competitor-pages/${account}`, { mode: 'link_only' });
    expect((await pageOf(account)).page).toMatchObject({ mode: 'link_only', coverage: 'limited' });
    const other = await call<ApiError>('PATCH', `competitor-pages/${account}`, { url });
    expect([other.status, other.body.message]).toEqual([409, REFUSED.otherKind]);
    await call('PATCH', `competitor-pages/${account}`, {
      terms_note: 'Asked in writing',
      terms_read: true,
    });
    expect((await pageOf(account)).page).toMatchObject({
      terms_note: 'Asked in writing',
      terms_read_on: TODAY,
      terms_read_by: PERSON.display_name,
    });
    expect((await call('PATCH', `competitors/${randomUUID()}`, { main: true })).status).toBe(404);
    expect((await call('PATCH', 'competitors/not-an-id', { main: true })).status).toBe(404);
  });

  it('keeps our own site', async () => {
    const { rows } = await pool.query<{ id: string }>(`SELECT id FROM competitor WHERE is_us`);
    const answer = await call<ApiError>('PATCH', `competitors/${rows[0]!.id}`, { archived: true });
    expect([answer.status, answer.body.message]).toEqual([409, REFUSED.ours]);
  });

  it('draws a picture anew, keeps it private, and says its day', async () => {
    const withData = await sharp(await png(1200, 7000))
      .withExif({ IFD0: { Make: 'TestPhone' } })
      .jpeg()
      .toBuffer();
    const sent = await upload(page, withData, { note: '  Their table on a phone ' });
    expect(sent.statusCode, sent.body).toBe(201);
    const { id } = sent.json<CompetitorMade>();
    const shown = await pageOf(page);
    expect(shown.page.coverage).toBe('available');
    expect(shown.page.latest.phone?.id).toBe(id);
    expect(shown.page.latest.desktop).toBeNull();
    expect(shown.pictures.find((one) => one.id === id)).toMatchObject({
      seen_on: TODAY,
      expires_on: addDays(TODAY, 180),
      note: 'Their table on a phone',
      added_by: PERSON.display_name,
      state: 'kept',
      width: 1200,
      height: 7000,
      thumb_width: 480,
      thumb_height: 600,
    });
    const file = await app.inject({
      method: 'GET',
      url: `/console/competitor-pictures/${id}/file`,
    });
    expect(file.statusCode).toBe(200);
    expect(file.headers).toMatchObject({
      'content-type': 'image/webp',
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      'referrer-policy': 'no-referrer',
      'content-disposition': `inline; filename="page-${TODAY}.webp"`,
    });
    const meta = await sharp(file.rawPayload).metadata();
    expect([meta.format, meta.width, meta.height, meta.exif]).toEqual([
      'webp',
      1200,
      7000,
      undefined,
    ]);
    const thumb = await app.inject({
      method: 'GET',
      url: `/console/competitor-pictures/${id}/thumb`,
    });
    expect((await sharp(thumb.rawPayload).metadata()).height).toBe(600);
    expect(await audits(id)).toMatchObject([
      { action: 'competitor.picture_added', previous: null, next: { page_id: page } },
    ]);
  });

  it('keeps an account for less time than a page', async () => {
    const account = await made(`competitors/${competitor}/pages`, {
      url: `https://www.instagram.com/r_${RUN}`,
      topic: 'account',
    });
    const id = await added(account);
    expect((await pageOf(account)).pictures.find((one) => one.id === id)?.expires_on).toBe(
      addDays(TODAY, 90),
    );
    const old = await upload(account, await png(), { seen_on: addDays(TODAY, -90) });
    expect([old.statusCode, old.json<ApiError>().fields?.['seen_on']]).toEqual([
      400,
      'Pictures of this page are kept 90 days: this one is older.',
    ]);
  });

  it('refuses what is no picture, what is too tall, what is here already, and a link only page', async () => {
    const before = readdirSync(join(root, 'pictures', page)).length;
    const refusals = async (bytes: Buffer, type?: string) => {
      const answer = await upload(page, bytes, {}, type);
      return [answer.statusCode, answer.json<ApiError>().message];
    };
    expect(await refusals(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toEqual([
      400,
      IMAGE_REFUSALS.type,
    ]);
    expect(await refusals(await png(1080, 9000))).toEqual([400, IMAGE_REFUSALS.tooTall]);
    expect((await refusals(await png(), 'image/png'))[0]).toBe(415);
    const same = await png();
    expect((await upload(page, same)).statusCode).toBe(201);
    expect(await refusals(same)).toEqual([409, REFUSED.same]);
    const link = await made(`competitors/${competitor}/pages`, {
      url: `https://x.com/l_${RUN}`,
      topic: 'account',
      mode: 'link_only',
    });
    const refused = await upload(link, await png());
    expect([refused.statusCode, refused.json<ApiError>().message]).toEqual([409, REFUSED.linkOnly]);
    expect((await upload(randomUUID(), await png())).statusCode).toBe(404);
    // The one that was taken left two files; the refused ones none.
    expect(readdirSync(join(root, 'pictures', page))).toHaveLength(before + 2);
    // Without a note and a day there is no picture.
    const bare = await app.inject({
      method: 'POST',
      url: `/console/competitor-pages/${page}/pictures`,
      headers: { 'content-type': 'application/octet-stream' },
      payload: same,
    });
    expect(Object.keys(bare.json<ApiError>().fields ?? {}).sort()).toEqual([
      'device',
      'note',
      'seen_on',
    ]);
  });

  it('takes a picture away for a reason: the files go, the row and its notes stay', async () => {
    const id = await added();
    await made(`competitor-pictures/${id}/notes`, { kind: 'strength', body: 'Clear table' });
    expect((await call('POST', `competitor-pictures/${id}/remove`, {})).status).toBe(400);
    const linked = await call<ApiError>('PATCH', `competitor-pages/${page}`, { mode: 'link_only' });
    expect([linked.status, linked.body.message]).toEqual([409, REFUSED.holdsPictures]);
    const gone = await call('POST', `competitor-pictures/${id}/remove`, { reason: 'They asked' });
    expect(gone.status, gone.raw).toBe(200);
    expect(existsSync(join(root, 'pictures', page, `${id}.webp`))).toBe(false);
    expect(existsSync(join(root, 'pictures', page, `${id}-thumb.webp`))).toBe(false);
    expect(
      (await app.inject({ method: 'GET', url: `/console/competitor-pictures/${id}/file` }))
        .statusCode,
    ).toBe(404);
    expect((await pageOf(page)).pictures.find((one) => one.id === id)).toMatchObject({
      state: 'removed',
      removed_by: PERSON.display_name,
      removed_why: 'They asked',
      notes: [{ body: 'Clear table' }],
    });
    expect((await audits(id)).at(-1)).toMatchObject({
      action: 'competitor.picture_removed',
      reason: 'They asked',
      previous: { page_id: page, note: 'The first screen' },
    });
    expect((await call('POST', `competitor-pictures/${id}/remove`, { reason: 'x' })).status).toBe(
      409,
    );
  });

  it('ends a picture on its day: off the page at once, off the disk with the daily pass', async () => {
    const [old, kept] = [await added(), await added()];
    await pool.query(
      `UPDATE competitor_picture SET seen_on = $2::date - 100, expires_on = $2::date WHERE id = $1`,
      [old, TODAY],
    );
    const state = async () => (await pageOf(page)).pictures.find((one) => one.id === old)?.state;
    expect(await state()).toBe('expired');
    const file = () =>
      app.inject({ method: 'GET', url: `/console/competitor-pictures/${old}/file` });
    expect((await file()).statusCode).toBe(404);
    const paths = [`${old}.webp`, `${old}-thumb.webp`].map((name) =>
      join(root, 'pictures', page, name),
    );
    expect(paths.map((path) => existsSync(path))).toEqual([true, true]);
    const past = new Date(Date.now() - 7_200_000);
    for (const path of paths) utimesSync(path, past, past);

    const result = await app.get(CompetitorExpiry).run(new Date());
    expect(result.expired).toBeGreaterThanOrEqual(1);
    expect(paths.map((path) => existsSync(path))).toEqual([false, false]);
    expect(existsSync(join(root, 'pictures', page, `${kept}.webp`))).toBe(true);
    expect(await state()).toBe('expired');
    const { rows } = await pool.query(
      `SELECT 1 FROM console_audit WHERE action = 'competitor.pictures_expired'
          AND actor_id IS NULL AND actor_name = 'automation' AND previous->'pictures' ? $1`,
      [old],
    );
    expect(rows).toHaveLength(1);
    await withTriggersOff(pool, async (client) => {
      await client.query(
        `DELETE FROM console_audit WHERE action = 'competitor.pictures_expired' AND previous->'pictures' ? $1`,
        [old],
      );
    });
  });

  it('wants a new picture when one is asked for or the last is old, and the next one ends it', async () => {
    const own = await made(`competitors/${competitor}/pages`, {
      url: `https://due-${RUN}.com/`,
      topic: 'news',
    });
    const due = async () => (await pageOf(own)).page;
    expect(await due()).toMatchObject({ coverage: 'not_supplied', due: null });
    await added(own, { seen_on: addDays(TODAY, -31) });
    expect(await due()).toMatchObject({ coverage: 'delayed', due: { why: 'old', asked_by: null } });
    await call('POST', `competitor-pages/${own}/ask`, { asked: true });
    expect((await due()).due).toMatchObject({ why: 'asked', asked_by: PERSON.display_name });
    await added(own, { device: 'desktop' });
    // The page is covered again; the picture of the other width is as old as it was.
    expect(await due()).toMatchObject({
      coverage: 'available',
      due: null,
      kept: 2,
      latest: { phone: { fresh: false }, desktop: { fresh: true } },
    });
    // The day its last picture goes it is wanted all the more.
    await pool.query(
      `UPDATE competitor_picture SET seen_on = $2::date - 100, expires_on = $2::date
        WHERE page_id = $1`,
      [own, TODAY],
    );
    expect(await due()).toMatchObject({ coverage: 'not_supplied', due: { why: 'old' }, gone: 2 });
  });

  it('takes nothing for a competitor that was put away, and nothing past the room', async () => {
    const rival = await made('competitors', { name: `Away ${RUN}`, field: 'media' });
    const its = await made(`competitors/${rival}/pages`, {
      url: `https://away-${RUN}.com/`,
      topic: 'home',
    });
    const wanted = async () =>
      (await call<CompetitorPageResponse>('GET', `competitor-pages/${its}`)).body.page.due;
    await call('POST', `competitor-pages/${its}/ask`, { asked: true });
    expect(await wanted()).toMatchObject({ why: 'asked' });
    await call('PATCH', `competitors/${rival}`, { archived: true });
    // What cannot be added is not asked for.
    expect(await wanted()).toBeNull();
    expect((await upload(its, await png())).statusCode).toBe(409);
    const more = { url: `https://away-${RUN}.com/news`, topic: 'news' };
    expect((await call('POST', `competitors/${rival}/pages`, more)).status).toBe(409);
    await call('PATCH', `competitors/${rival}`, { archived: false });

    const big = await added(its);
    await pool.query(`UPDATE competitor_picture SET byte_size = $2 WHERE id = $1`, [
      big,
      COMPETITOR_STORAGE_MAX_BYTES,
    ]);
    const full = await upload(its, await png());
    expect(full.statusCode).toBe(409);
    expect(full.json<ApiError>().message).toMatch(/^The room for pictures is full/);
    await call('POST', `competitor-pictures/${big}/remove`, { reason: 'Room' });
    expect((await upload(its, await png())).statusCode).toBe(201);
  });

  it('notes a part of a picture, turns an idea into a request, and saves a comparison', async () => {
    const [one, two] = [await added(), await added()];
    const area = { x: 0.1, y: 0.25, w: 0.5, h: 0.125 };
    const note = await made(`competitor-pictures/${one}/notes`, {
      kind: 'idea',
      body: 'Ours could do this',
      area,
    });
    const seen = 'Rival, home page, 26 December';
    expect((await call('POST', `competitor-notes/${randomUUID()}/request`, { seen })).status).toBe(
      404,
    );
    expect((await call('POST', `competitor-notes/${note}/request`, {})).status).toBe(400);
    const request = await made(`competitor-notes/${note}/request`, { seen });
    const { rows } = await pool.query<{ title: string; body: string; created_by: string }>(
      `SELECT title, body, created_by FROM console_request WHERE id = $1`,
      [request],
    );
    expect(rows[0]).toEqual({
      title: 'Ours could do this',
      body: `Ours could do this\n\n${seen}`,
      created_by: PERSON.id,
    });
    // Pressed again, or from the other person's open list: told so, and nothing is made.
    const again = await call<ApiError>('POST', `competitor-notes/${note}/request`, { seen });
    expect(again.status).toBe(409);
    expect(again.body.message).toBe('This idea is a request already.');
    expect(await requestsMade()).toBe(1);
    const notes = (await call<CompetitorNotesResponse>('GET', 'competitor-notes')).body.notes;
    expect(notes.find((each) => each.id === note)).toMatchObject({
      kind: 'idea',
      area,
      request_id: request,
      picture: { id: one, competitor: { id: competitor }, page: { id: page } },
    });

    const comparison = await made('competitor-comparisons', {
      title: 'First screens',
      pictures: [two, one],
    });
    await call('PATCH', `competitor-comparisons/${comparison}`, { conclusion: 'Theirs is calmer' });
    const saved = (await call<CompetitorComparisonsResponse>('GET', 'competitor-comparisons')).body
      .comparisons;
    expect(saved.find((each) => each.id === comparison)).toMatchObject({
      title: 'First screens',
      conclusion: 'Theirs is calmer',
      pictures: [{ id: two }, { id: one }],
    });
    const asked = await call<CompetitorPicturesResponse>(
      'GET',
      `competitor-pictures?ids=${one},${randomUUID()},${two}`,
    );
    expect(asked.body.pictures.map((each) => each.id)).toEqual([one, two]);
    // One that is gone cannot be put beside another any more.
    await call('POST', `competitor-pictures/${two}/remove`, { reason: 'Wrong page' });
    expect(
      (await call('POST', 'competitor-comparisons', { title: 'x', pictures: [one, two] })).status,
    ).toBe(409);
    expect((await call('DELETE', `competitor-comparisons/${comparison}`)).status).toBe(200);
    expect((await call('DELETE', `competitor-notes/${note}`)).status).toBe(200);
    expect((await audits(note)).at(-1)).toMatchObject({
      action: 'competitor.note_removed',
      previous: { body: 'Ours could do this' },
    });
  });

  it('stores pictures of one page sent together, and sends a third one back unread', async () => {
    const pictures = [await png(), await png(), await png()];
    const sent = await Promise.all(pictures.map((bytes) => upload(page, bytes)));
    const codes = sent.map((one) => one.statusCode).sort();
    // Two at once from one person; none of them ends in the database's own quarrel.
    expect(codes).toEqual([201, 201, 429]);
    const late = sent.find((one) => one.statusCode === 429)!;
    expect(late.headers['retry-after']).toBe('5');
    // The places are given back.
    expect((await upload(page, await png())).statusCode).toBe(201);
  });

  it('refuses a part too small to see and drops half a character, never with a 500', async () => {
    const picture = await added();
    const note = (body: string, w: number, x = 0) =>
      call<ApiError>('POST', `competitor-pictures/${picture}/notes`, {
        kind: 'remark',
        body,
        area: { x, y: 0, w, h: 0.5 },
      });
    expect((await note('Small', 1e-50)).status).toBe(400);
    expect((await note('Half \ud83d of one', 0.5)).status).toBe(201);
    // Rounded where it was drawn, and to the edge when it is a hair past it.
    expect((await note('Edge', 0.5001, 0.5)).status).toBe(201);
    expect((await note('Corner', 0.5, 1e-50)).status).toBe(201);
    expect((await note('Outside', 0.6, 0.5)).status).toBe(400);
  });

  it('makes one request of an idea pressed twice at once, and none past the hour’s ceiling', async () => {
    const picture = await added();
    const idea = () =>
      made(`competitor-pictures/${picture}/notes`, { kind: 'idea', body: 'Try it' });
    const ask = (note: string) =>
      call<ApiError>('POST', `competitor-notes/${note}/request`, { seen: 'Rival, home page' });
    const before = await requestsMade();
    const twice = await idea();
    const both = await Promise.all([ask(twice), ask(twice)]);
    expect(both.map((one) => one.status).sort()).toEqual([201, 409]);
    expect(await requestsMade()).toBe(before + 1);

    // The requests' own ceiling holds here too, and a refusal leaves nothing half made.
    const late = await idea();
    const { rows } = await pool.query<{ request_id: string }>(
      `SELECT request_id FROM competitor_note WHERE id = $1`,
      [twice],
    );
    await pool.query(
      `INSERT INTO console_request_event (request_id, kind, actor_id)
       SELECT $1, 'created', $2 FROM generate_series(1, (SELECT per_hour FROM rate_limit WHERE action = 'console_request'))`,
      [rows[0]!.request_id, PERSON.id],
    );
    const refusals = async (): Promise<number> =>
      (
        await pool.query<{ n: number }>(
          `SELECT coalesce(sum(count), 0)::int AS n FROM rate_refusal WHERE action = 'console_request'`,
        )
      ).rows[0]!.n;
    const counted = await refusals();
    const over = await ask(late);
    expect(over.status).toBe(429);
    // The count of refusals is kept, though nothing else of the step is.
    expect(await refusals()).toBeGreaterThan(counted);
    expect(over.body.message).toMatch(/^That is the most changes to the requests an hour allows\./);
    expect(await requestsMade()).toBe(before + 1);
    const notes = (await call<CompetitorNotesResponse>('GET', 'competitor-notes')).body.notes;
    expect(notes.find((each) => each.id === late)?.request_id).toBeNull();
  });

  it('stops at the ceilings of an hour, pictures and changes apart', async () => {
    const limit = async (action: string, perHour: number): Promise<void> => {
      await pool.query(`UPDATE rate_limit SET per_hour = $2 WHERE action = $1`, [action, perHour]);
    };
    try {
      await limit('console_competitor_picture', 1);
      await added();
      const over = await upload(page, await png());
      expect(over.statusCode).toBe(429);
      expect(Number(over.headers['retry-after'])).toBeGreaterThan(0);
      expect((await call('PATCH', `competitors/${competitor}`, { main: true })).status).toBe(200);
      await limit('console_competitor', 1);
      const answer = await call<ApiError>('PATCH', `competitors/${competitor}`, { main: false });
      expect([answer.status, answer.body.error]).toEqual([429, 'rate_limited']);
    } finally {
      await limit('console_competitor_picture', 40);
      await limit('console_competitor', 120);
    }
  });
});
