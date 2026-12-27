import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PictureFiles, pictureKeys } from './files';
import { IMAGE_REFUSALS, PAGE_PROFILE, processUpload } from './upload';

/**
 * The shared picture code as the competitors page uses it (T-2370, D-620);
 * how a request's picture is stored is `request-images.spec.ts`'s.
 */
const solid = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: { r: 200, g: 60, b: 20 } } });

describe('a page picture', () => {
  it('keeps a long page as it is, and its thumbnail is the top of it', async () => {
    // A green band at the very top: the thumbnail must show it.
    const page = await solid(1080, 7000)
      .composite([
        {
          input: await sharp({
            create: { width: 1080, height: 300, channels: 3, background: { r: 0, g: 200, b: 0 } },
          })
            .png()
            .toBuffer(),
          top: 0,
          left: 0,
        },
      ])
      .png()
      .toBuffer();
    const stored = await processUpload(page, 'image/png', PAGE_PROFILE);
    if (!stored.ok) throw new Error(stored.reason);
    expect([stored.value.full.width, stored.value.full.height]).toEqual([1080, 7000]);
    expect([stored.value.thumb.width, stored.value.thumb.height]).toEqual([480, 600]);
    const { data } = await sharp(stored.value.thumb.bytes)
      .extract({ left: 240, top: 20, width: 1, height: 1 })
      .raw()
      .toBuffer({ resolveWithObject: true });
    expect(data[1]).toBeGreaterThan(150);
    expect(data[0]).toBeLessThan(60);
  });

  it('refuses a page too tall to stay readable, in its own sentence', async () => {
    const tall = await solid(1080, 9000).png().toBuffer();
    expect(await processUpload(tall, 'image/png', PAGE_PROFILE)).toEqual({
      ok: false,
      reason: IMAGE_REFUSALS.tooTall,
    });
    // Twice as wide, it is 4500 tall once it is narrowed to 1600.
    const wide = await processUpload(
      await solid(3200, 9000).jpeg().toBuffer(),
      'image/jpeg',
      PAGE_PROFILE,
    );
    expect(wide.ok && [wide.value.full.width, wide.value.full.height]).toEqual([1600, 4500]);
    // The teammate requests go on taking it, narrowed.
    const request = await processUpload(tall, 'image/png');
    expect(request.ok && request.value.full.height).toBe(2400);
  });

  it('is not enlarged when it is small', async () => {
    const small = await processUpload(
      await solid(300, 200).png().toBuffer(),
      'image/png',
      PAGE_PROFILE,
    );
    expect(small.ok && [small.value.full.width, small.value.full.height]).toEqual([300, 200]);
  });
});

describe('the files', () => {
  let root: string;
  const [owner, kept, gone, fresh] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'fmip-pictures-'));
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('have keys built here only: no path, no other folder, no name', () => {
    expect(() => pictureKeys('../out', owner, kept)).toThrow();
    expect(() => pictureKeys('pictures', '..', kept)).toThrow();
    expect(() => pictureKeys('pictures', owner, 'a.webp')).toThrow();
    const files = new PictureFiles(root, 'pictures');
    for (const key of [
      `other/${owner}/${kept}.webp`,
      `pictures/${owner}/../../${kept}.webp`,
      `pictures/${owner}/${kept}.png`,
      '/etc/passwd',
    ])
      expect(() => files.pathOf(key)).toThrow();
  });

  it('a sweep deletes what no row keeps, once it is an hour old, and nothing else', async () => {
    const files = new PictureFiles(root, 'pictures');
    const before = new Date(Date.now() - 3_600_000);
    expect(await files.sweep(new Set(), before)).toBe(0);
    const keep = pictureKeys('pictures', owner, kept);
    const drop = pictureKeys('pictures', owner, gone);
    const lone = pictureKeys('pictures', randomUUID(), randomUUID());
    const young = pictureKeys('pictures', owner, fresh);
    for (const key of [keep.full, keep.thumb, drop.full, drop.thumb, lone.full, young.full])
      await files.put(key, Buffer.from('x'));
    // What a crash in the middle of a write leaves.
    const half = `${files.pathOf(drop.full)}.1.abc.tmp`;
    writeFileSync(half, 'x');
    // Something of another use, beside this folder.
    await mkdir(join(root, 'elsewhere', owner), { recursive: true });
    const other = join(root, 'elsewhere', owner, `${gone}.webp`);
    writeFileSync(other, 'x');
    const old = new Date(Date.now() - 7_200_000);
    for (const path of [
      ...[keep.full, keep.thumb, drop.full, drop.thumb, lone.full].map((key) => files.pathOf(key)),
      half,
      other,
    ])
      utimesSync(path, old, old);

    expect(await files.sweep(new Set([keep.full, keep.thumb]), before)).toBe(4);
    expect(existsSync(files.pathOf(keep.full)) && existsSync(files.pathOf(keep.thumb))).toBe(true);
    expect(existsSync(files.pathOf(young.full))).toBe(true);
    expect(existsSync(other)).toBe(true);
    expect(existsSync(files.pathOf(drop.full)) || existsSync(half)).toBe(false);
    expect(existsSync(join(files.pathOf(lone.full), '..'))).toBe(false);
  });
});
