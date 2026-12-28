/**
 * A picture somebody uploads to the console (T-1731, D-357; shared since
 * T-2370, D-620): what it may be, and the re-encoding that makes the stored
 * file.
 *
 * An upload is trusted for nothing. Its first bytes decide what it is (never
 * its name or the type the browser said); the decoder must agree with them;
 * and what is stored is a new WebP drawn from the decoded pixels, with no
 * metadata at all: sharp writes none unless asked to, so the EXIF block (and
 * any GPS position in it), XMP, IPTC and the ICC profile are left behind. The
 * orientation the EXIF said is applied to the pixels first, so a phone photo
 * stands the right way up without it.
 *
 * Whoever stores pictures names a profile: how large the stored picture is,
 * and how its thumbnail is made. All of them share one queue, so that two
 * uploads to two pages are still decoded one after the other.
 */

import { createHash } from 'node:crypto';
import {
  CONSOLE_REQUEST_IMAGE_LONG_SIDE,
  CONSOLE_REQUEST_IMAGE_MAX_BYTES,
  CONSOLE_REQUEST_IMAGE_THUMB_SIDE,
} from '@fmip/contracts/console';
import sharp, { type ResizeOptions, type Sharp } from 'sharp';

/** The stored file's type, and its thumbnail's. */
export const STORED_TYPE = 'image/webp';

/**
 * The most pixels a decoded upload may have: about a 48-megapixel phone
 * photo. A small file that decodes to far more is a decompression bomb.
 */
export const MAX_INPUT_PIXELS = 50_000_000;

/**
 * The most memory its pixels may take, all channels at their own depth: 50
 * million pixels of a screenshot, and far fewer of a sixteen-bit picture,
 * which the number of pixels alone would let through at twice the size.
 */
export const MAX_DECODED_BYTES = 200_000_000;
/** A picture still being decoded after this is given up: the next one waits for it. */
const DECODE_SECONDS = 20;

/** Bytes of one channel of one pixel, by sharp's name for the depth. */
const DEPTH_BYTES: Record<string, number> = { ushort: 2, short: 2, uint: 4, int: 4, float: 4 };

/** WebP quality of the stored picture and of the thumbnail: text in a screenshot stays sharp. */
export const FULL_QUALITY = 86;
export const THUMB_QUALITY = 76;

export type UploadType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';

export type Sniffed = { kind: 'ok'; type: UploadType } | { kind: 'heic' } | { kind: 'unknown' };

/** HEIF brands of a HEVC-coded picture (an iPhone's `.heic`); AVIF is not among them. */
const HEIC_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1']);

const ascii = (bytes: Buffer, start: number, end: number): string =>
  bytes.subarray(start, end).toString('latin1');

/** What the first bytes say the file is; never the name or the stated type. */
export function sniffUpload(bytes: Buffer): Sniffed {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(PNG_SIGNATURE))
    return { kind: 'ok', type: 'image/png' };
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return { kind: 'ok', type: 'image/jpeg' };
  if (bytes.length >= 6 && /^GIF8[79]a$/.test(ascii(bytes, 0, 6)))
    return { kind: 'ok', type: 'image/gif' };
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP')
    return { kind: 'ok', type: 'image/webp' };
  if (bytes.length >= 12 && ascii(bytes, 4, 8) === 'ftyp' && HEIC_BRANDS.has(ascii(bytes, 8, 12)))
    return { kind: 'heic' };
  return { kind: 'unknown' };
}
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** sharp's name for each accepted type: the decoder must agree with the first bytes. */
const DECODER_FORMAT: Record<UploadType, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpeg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

/** The refusals, as sentences the console words in Persian (`app/console/words.ts`). */
export const IMAGE_REFUSALS = {
  empty: 'The picture is empty.',
  tooBig: `A picture is at most ${CONSOLE_REQUEST_IMAGE_MAX_BYTES / 1024 / 1024} MB.`,
  heic: 'HEIC pictures cannot be read here. Send a screenshot or a JPEG instead.',
  type: 'Only PNG, JPEG, WebP and GIF pictures are accepted.',
  unreadable: 'The picture could not be read.',
  tooManyPixels: 'The picture has too many pixels.',
  tooTall: 'The picture is too tall to be read here. Cut the part that matters.',
} as const;

export type Checked<T> = { ok: true; value: T } | { ok: false; reason: string };

/** An upload's bytes, before decoding: not empty, not over the cap, a type we take. */
export function checkUpload(bytes: Buffer): Checked<UploadType> {
  if (bytes.length === 0) return { ok: false, reason: IMAGE_REFUSALS.empty };
  if (bytes.length > CONSOLE_REQUEST_IMAGE_MAX_BYTES)
    return { ok: false, reason: IMAGE_REFUSALS.tooBig };
  const sniffed = sniffUpload(bytes);
  if (sniffed.kind === 'heic') return { ok: false, reason: IMAGE_REFUSALS.heic };
  if (sniffed.kind === 'unknown') return { ok: false, reason: IMAGE_REFUSALS.type };
  return { ok: true, value: sniffed.type };
}

/** How one use of pictures stores them. */
export interface PictureProfile {
  /** The stored picture fits inside this, and is never enlarged. */
  full: { width: number; height: number };
  thumb: ResizeOptions;
  /** The thumbnail of a picture wider in shape than `thumb`, when it is made another way. */
  thumbWide?: ResizeOptions;
  /**
   * A picture that fits only by being narrowed is refused instead: a phone's
   * long page squeezed to the height limit is a strip nobody can read.
   */
  refuseTooTall: boolean;
}

/** The teammate requests (D-357): the long side at most 2400 px, a thumbnail of the whole. */
export const REQUEST_PROFILE: PictureProfile = {
  full: { width: CONSOLE_REQUEST_IMAGE_LONG_SIDE, height: CONSOLE_REQUEST_IMAGE_LONG_SIDE },
  thumb: {
    width: CONSOLE_REQUEST_IMAGE_THUMB_SIDE,
    height: CONSOLE_REQUEST_IMAGE_THUMB_SIDE,
    fit: 'inside',
    withoutEnlargement: true,
  },
  refuseTooTall: false,
};

/**
 * A page of a site or an app (D-620): often far taller than wide, read from
 * its top. At most 1600 px wide and 8000 tall; the thumbnail is the top of
 * the page, four by five, not a thin strip of all of it. A picture wider than
 * that (a computer's screen) is shown whole: cut, it would lose its two sides.
 */
export const PAGE_PROFILE: PictureProfile = {
  full: { width: 1600, height: 8000 },
  thumb: { width: 480, height: 600, fit: 'cover', position: 'top', withoutEnlargement: true },
  thumbWide: { width: 480, height: 600, fit: 'inside', withoutEnlargement: true },
  refuseTooTall: true,
};

export interface EncodedImage {
  bytes: Buffer;
  width: number;
  height: number;
  sha256: string;
}

export interface ProcessedImage {
  full: EncodedImage;
  thumb: EncodedImage;
}

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

// One picture at a time in this process, like the media module's variants:
// the server has two cores that also serve every page.
let queue: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work, work);
  queue = run.catch(() => undefined);
  return run;
}

/**
 * Decodes an upload whose first bytes said `type` and writes the stored
 * picture and its thumbnail as the profile says, both WebP without metadata.
 * A GIF gives its first frame. Refuses what the decoder cannot read, what it
 * reads as another format than the first bytes said, and what has too many
 * pixels.
 */
export function processUpload(
  bytes: Buffer,
  type: UploadType,
  profile: PictureProfile = REQUEST_PROFILE,
): Promise<Checked<ProcessedImage>> {
  return oneAtATime(async () => {
    const input = (): Sharp =>
      sharp(bytes, { limitInputPixels: MAX_INPUT_PIXELS, failOn: 'error', pages: 1 }).timeout({
        seconds: DECODE_SECONDS,
      });
    let format: string | undefined;
    let pixels: number;
    let decoded: number;
    let shape: { width: number; height: number };
    try {
      const meta = await input().metadata();
      format = meta.format;
      const [wide, high] = [meta.width ?? 0, meta.height ?? 0];
      pixels = wide * high;
      decoded = pixels * (meta.channels ?? 4) * (DEPTH_BYTES[meta.depth ?? ''] ?? 1);
      // Orientations 5 to 8 lie on their side: `rotate()` below swaps the two.
      shape =
        (meta.orientation ?? 1) >= 5
          ? { width: high, height: wide }
          : { width: wide, height: high };
    } catch (error) {
      return {
        ok: false,
        reason: /pixel limit/i.test(String(error))
          ? IMAGE_REFUSALS.tooManyPixels
          : IMAGE_REFUSALS.unreadable,
      };
    }
    if (format !== DECODER_FORMAT[type] || pixels <= 0)
      return { ok: false, reason: IMAGE_REFUSALS.unreadable };
    if (pixels > MAX_INPUT_PIXELS || decoded > MAX_DECODED_BYTES)
      return { ok: false, reason: IMAGE_REFUSALS.tooManyPixels };
    if (
      profile.refuseTooTall &&
      shape.height * Math.min(1, profile.full.width / shape.width) > profile.full.height
    )
      return { ok: false, reason: IMAGE_REFUSALS.tooTall };
    try {
      const full = await input()
        .rotate()
        .resize({ ...profile.full, fit: 'inside', withoutEnlargement: true })
        .webp({ quality: FULL_QUALITY, effort: 4 })
        .toBuffer({ resolveWithObject: true });
      const { thumb: usual, thumbWide } = profile;
      const wide = shape.width * (usual.height ?? 0) > shape.height * (usual.width ?? 0);
      const thumb = await sharp(full.data)
        .resize(wide && thumbWide !== undefined ? thumbWide : usual)
        .webp({ quality: THUMB_QUALITY, effort: 4 })
        .toBuffer({ resolveWithObject: true });
      return {
        ok: true,
        value: {
          full: {
            bytes: full.data,
            width: full.info.width,
            height: full.info.height,
            sha256: sha256(full.data),
          },
          thumb: {
            bytes: thumb.data,
            width: thumb.info.width,
            height: thumb.info.height,
            sha256: sha256(thumb.data),
          },
        },
      };
    } catch {
      return { ok: false, reason: IMAGE_REFUSALS.unreadable };
    }
  });
}
