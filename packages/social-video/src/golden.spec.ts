import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { renderStill, selectComposition } from '@remotion/renderer';
import { describe, expect, it } from 'vitest';
import { parseClipProps, type ClipLocale, type ClipProps } from './props.ts';

// Golden frames (T-1935): the first, a middle and the last frame of each
// aspect, drawn by the real renderer and compared with the pictures kept in
// `golden/`, within a small tolerance. They need the prebuilt bundle and
// Chrome Headless Shell, so they run where both exist (the worker's image,
// README "Golden frames") and are skipped elsewhere; `frames.spec.ts` reads
// the same frames as markup everywhere.
//
//   GOLDEN_UPDATE=1   writes the pictures instead of comparing them.

const ROOT = join(import.meta.dirname, '..');
const BUNDLE = process.env.SOCIAL_VIDEO_BUNDLE ?? join(ROOT, 'build');
const BROWSER = process.env.SOCIAL_VIDEO_BROWSER ?? null;
const canRender =
  existsSync(join(BUNDLE, 'index.html')) &&
  (BROWSER !== null || existsSync(join(process.cwd(), 'node_modules', '.remotion')));
const UPDATE = process.env.GOLDEN_UPDATE === '1';

/** A channel may differ by this much (font edges across machines) ... */
const CHANNEL_TOLERANCE = 24;
/** ... in at most this share of a frame's pixels. */
const PIXEL_TOLERANCE = 0.002;

// The real fixture holds no usable colour (one null, one placeholder), so both
// its sides are the slate; the sample fixture is the colour path.
const GOLDEN: { composition: string; fixture: string; locale: ClipLocale; frames: number[] }[] = [
  // T-1937: the weekly model check, both aspects, the poster, the count and the hold.
  {
    composition: 'weekly-model-check-9x16',
    fixture: 'weekly-model-check',
    locale: 'en',
    frames: [0, 130, 449],
  },
  {
    composition: 'weekly-model-check-4x5',
    fixture: 'weekly-model-check',
    locale: 'en',
    frames: [0, 130, 449],
  },
  {
    composition: 'matchday-preview-9x16',
    fixture: 'matchday-preview',
    locale: 'en',
    frames: [0, 225, 449],
  },
  {
    composition: 'matchday-preview-4x5',
    fixture: 'matchday-preview',
    locale: 'en',
    frames: [0, 225, 449],
  },
  {
    composition: 'matchday-preview-9x16',
    fixture: 'matchday-preview',
    locale: 'fa',
    frames: [449],
  },
  {
    composition: 'matchday-preview-9x16',
    fixture: 'matchday-preview-sample-colours',
    locale: 'en',
    frames: [449],
  },
  {
    composition: 'matchday-preview-4x5',
    fixture: 'matchday-preview-sample-colours',
    locale: 'en',
    frames: [0],
  },
  // T-2216: sample matches at the edges -- extra time, a shoot-out and goals minutes apart
  // (the poster's longest line), nine goals to one side, and the Persian frame mirrored.
  {
    composition: 'full-time-result-9x16',
    fixture: 'full-time-result-sample-shoot-out',
    locale: 'en',
    frames: [0, 449],
  },
  {
    composition: 'full-time-result-9x16',
    fixture: 'full-time-result-sample-shoot-out',
    locale: 'fa',
    frames: [449],
  },
  {
    composition: 'full-time-result-4x5',
    fixture: 'full-time-result-sample-nine',
    locale: 'en',
    frames: [449],
  },
  {
    composition: 'full-time-result-9x16',
    fixture: 'full-time-result',
    locale: 'en',
    frames: [0, 225, 449],
  },
  {
    composition: 'full-time-result-4x5',
    fixture: 'full-time-result',
    locale: 'en',
    frames: [0, 225, 449],
  },
];

/** An 8-bit, non-interlaced RGB or RGBA PNG as raw rows: all Remotion writes. */
function decodePng(file: Buffer): {
  width: number;
  height: number;
  channels: number;
  data: Buffer;
} {
  let at = 8;
  let width = 0;
  let height = 0;
  let channels = 0;
  const idat: Buffer[] = [];
  while (at < file.length) {
    const length = file.readUInt32BE(at);
    const type = file.toString('latin1', at + 4, at + 8);
    const body = file.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const colour = body[9];
      if (body[8] !== 8 || (colour !== 2 && colour !== 6) || body[12] !== 0)
        throw new Error('Not an 8-bit, non-interlaced RGB or RGBA PNG');
      channels = colour === 6 ? 4 : 3;
    } else if (type === 'IDAT') idat.push(body);
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const data = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y += 1) {
    const filter = raw[y * (stride + 1)]!;
    const line = y * (stride + 1) + 1;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? data[y * stride + x - channels]! : 0;
      const up = y > 0 ? data[(y - 1) * stride + x]! : 0;
      const corner = x >= channels && y > 0 ? data[(y - 1) * stride + x - channels]! : 0;
      const p = left + up - corner;
      const paeth =
        Math.abs(p - left) <= Math.abs(p - up) && Math.abs(p - left) <= Math.abs(p - corner)
          ? left
          : Math.abs(p - up) <= Math.abs(p - corner)
            ? up
            : corner;
      const predicted = [0, left, up, (left + up) >> 1, paeth][filter] ?? 0;
      data[y * stride + x] = (raw[line + x]! + predicted) & 255;
    }
  }
  return { width, height, channels, data };
}

/** The share of pixels that differ by more than the channel tolerance. */
function difference(a: Buffer, b: Buffer): number {
  const p = decodePng(a);
  const q = decodePng(b);
  if (p.width !== q.width || p.height !== q.height) return 1;
  let off = 0;
  for (let i = 0; i < p.width * p.height; i += 1) {
    for (let c = 0; c < 3; c += 1) {
      if (Math.abs(p.data[i * p.channels + c]! - q.data[i * q.channels + c]!) > CHANNEL_TOLERANCE) {
        off += 1;
        break;
      }
    }
  }
  return off / (p.width * p.height);
}

describe.skipIf(!canRender)('golden frames', () => {
  const out = join(tmpdir(), 'fmip-social-video-golden');
  mkdirSync(out, { recursive: true });
  const draw = async (
    composition: string,
    fixture: string,
    locale: ClipLocale,
    frame: number,
  ): Promise<Buffer> => {
    const inputProps = parseClipProps<ClipProps>({
      ...(JSON.parse(readFileSync(join(ROOT, 'fixtures', `${fixture}.json`), 'utf8')) as object),
      locale,
    });
    const shared = {
      serveUrl: BUNDLE,
      inputProps,
      browserExecutable: BROWSER,
      logLevel: 'warn',
    } as const;
    const selected = await selectComposition({ ...shared, id: composition });
    const output = join(out, `${composition}-${locale}-${frame}.png`);
    await renderStill({
      ...shared,
      composition: selected,
      frame,
      output,
      imageFormat: 'png',
      overwrite: true,
    });
    return readFileSync(output);
  };

  for (const { composition, fixture, locale, frames } of GOLDEN) {
    for (const frame of frames) {
      const name = `${fixture.replace(/^(matchday-preview|full-time-result|weekly-model-check)/, composition)}-${locale}-f${String(frame).padStart(3, '0')}.png`;
      it(`${name} is the kept picture`, { timeout: 180_000 }, async () => {
        const drawn = await draw(composition, fixture, locale, frame);
        const kept = join(ROOT, 'golden', name);
        if (UPDATE) {
          mkdirSync(join(ROOT, 'golden'), { recursive: true });
          writeFileSync(kept, drawn);
          return;
        }
        expect(existsSync(kept), `${name}: no golden frame; run with GOLDEN_UPDATE=1`).toBe(true);
        expect(difference(drawn, readFileSync(kept))).toBeLessThanOrEqual(PIXEL_TOLERANCE);
      });
    }
  }

  it(
    'draws the same frame twice from the same props, byte for byte',
    { timeout: 180_000 },
    async () => {
      const first = await draw('matchday-preview-4x5', 'matchday-preview', 'en', 225);
      const second = await draw('matchday-preview-4x5', 'matchday-preview', 'en', 225);
      expect(second.equals(first)).toBe(true);
    },
  );

  it('tells a changed frame from the kept one', () => {
    const kept = readFileSync(join(ROOT, 'golden', 'matchday-preview-4x5-en-f000.png'));
    const other = readFileSync(join(ROOT, 'golden', 'matchday-preview-4x5-en-f449.png'));
    expect(difference(kept, kept)).toBe(0);
    expect(difference(kept, other)).toBeGreaterThan(PIXEL_TOLERANCE);
  });
});
