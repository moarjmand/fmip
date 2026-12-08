import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readMedia, writeMedia } from './news-media';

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
