import { createServer, type Server } from 'node:http';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fetchImage, readMedia, writeMedia } from './news-media';

/**
 * `writeMedia` (T-1322; T-2050): a file is there whole or not at all, also
 * when two requests write the same sized copy at once -- each writes a
 * temporary file of its own and renames it, so a reader meets one complete
 * copy and nothing is left behind.
 */
describe('writeMedia', () => {
  let root: string;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'news-media-'));
  });
  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it('leaves one whole file when many writers race for the same key', async () => {
    const key = 'news/sized/0b6f9c1e-3a52-4e0c-9d7a-1f2e3d4c5b6a-400.webp';
    const copies = Array.from({ length: 12 }, (_, i) => Buffer.alloc(256 * 1024 + i, i + 1));
    // On Linux every rename succeeds; Windows may refuse one onto a file being
    // replaced (EPERM). Either way a write that fails leaves nothing behind,
    // and the caller (the news route) only serves what it made itself.
    const settled = await Promise.allSettled(copies.map((bytes) => writeMedia(root, key, bytes)));
    expect(settled.some((result) => result.status === 'fulfilled')).toBe(true);
    const kept = await readMedia(root, key);
    expect(kept).not.toBeNull();
    expect(copies.some((bytes) => bytes.equals(kept!))).toBe(true);
    expect(await readdir(join(root, 'news', 'sized'))).toEqual([
      '0b6f9c1e-3a52-4e0c-9d7a-1f2e3d4c5b6a-400.webp',
    ]);
  });

  it('refuses a key that leaves the media directory', async () => {
    await expect(writeMedia(root, '../escape.webp', Buffer.from('x'))).rejects.toThrow(
      /escapes the media directory/,
    );
    expect(await readFile(join(root, '..', 'escape.webp')).catch(() => null)).toBeNull();
  });
});

/**
 * `fetchImage` (T-2298) against a real server, because the error of a cut
 * connection comes from the body and not from the request.
 */
describe('fetchImage', () => {
  const PHOTO = Buffer.alloc(200_000, 7);
  let server: Server;
  let base: string;
  let closed: string;
  beforeAll(async () => {
    server = createServer((request, response) => {
      if (request.url === '/refused') {
        response.writeHead(403).end();
        return;
      }
      response.writeHead(200, { 'content-type': 'image/jpeg', 'content-length': PHOTO.length });
      if (request.url === '/whole') {
        response.end(PHOTO);
        return;
      }
      response.write(PHOTO.subarray(0, 65_000), () => setTimeout(() => response.destroy(), 20));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    // A port that was open a moment ago: nobody answers there now.
    const gone = createServer();
    await new Promise<void>((resolve) => gone.listen(0, '127.0.0.1', resolve));
    closed = `http://127.0.0.1:${(gone.address() as AddressInfo).port}`;
    await new Promise((resolve) => gone.close(resolve));
  });
  afterAll(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  });

  it('answers with a whole photo', async () => {
    const photo = await fetchImage()(`${base}/whole`);
    expect(photo).toMatchObject({ ok: true, contentType: 'image/jpeg' });
    expect(photo.ok && Buffer.from(photo.bytes).equals(PHOTO)).toBe(true);
  });

  it('answers that a photo was cut part-way instead of throwing', async () => {
    expect(await fetchImage()(`${base}/cut`)).toEqual({
      ok: false,
      reason: 'download failed: terminated',
    });
  });

  it('answers that a photo was refused, or that nobody was there', async () => {
    expect(await fetchImage()(`${base}/refused`)).toEqual({
      ok: false,
      reason: 'the image answered 403',
    });
    expect(await fetchImage()(`${closed}/none`)).toEqual({
      ok: false,
      reason: 'download failed: fetch failed',
    });
  });
});
