// Draws the PWA icons (T-082) and the favicon from the mark (T-2401, D-630) without an image
// library: `public/icons/mark.svg` is read, its shapes rasterised with 4x4
// supersampling, and the result written as PNG through zlib.
//
//   node scripts/make-icons.mjs           write the icons under public/icons
//   node scripts/make-icons.mjs --check   exit 1 if a committed icon differs
//
// Writing also records `scripts/make-icons.manifest.json`: the SHA-256 of the
// mark, of this script and of every icon it wrote. `brand-mark.spec.ts` checks
// the committed files against it in milliseconds; rasterising all five icons
// is CPU-bound (about a second alone, over five on a busy CI runner beside the
// other suites), so the full `--check`, which also fails on a stale manifest,
// runs once as its own CI step (`pnpm --filter @fmip/web icons:check`).
//
// The mark is deliberately limited to what this file can draw: a first
// `<rect>` covering the whole view box (the tile) followed by `<rect>`,
// `<circle>` and `<polygon>` shapes and crescents, each with a hex `fill`. A
// crescent is a `<path>` of two arcs between the same two points. Anything
// else is refused rather than silently left out of the icons.
import { createHash } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
const SOURCE = join(OUT, 'mark.svg');
const SCRIPT = fileURLToPath(import.meta.url);
const MANIFEST = join(dirname(SCRIPT), 'make-icons.manifest.json');
/**
 * `/favicon.ico` (T-2017): browsers and crawlers ask for it whatever the
 * page's `<link rel="icon">` says. It sits at the root of `public`, which the
 * proxy's matcher leaves alone, and holds the 16 and 32 pixel marks as PNG
 * images inside an ICO directory, which every current browser reads.
 */
const FAVICON = join(OUT, '..', 'favicon.ico');
const FAVICON_SIZES = [16, 32];
const SAMPLES = 4;
/**
 * A maskable icon may be cropped to a circle of 40% of its size around the
 * centre; the tile is drawn full bleed and the figure shrunk into that zone.
 */
const MASKABLE_SCALE = 0.8;

const ICONS = [
  // The favicon where a browser does not draw `mark.svg` itself.
  ['icon-32.png', 32, { maskable: false }],
  ['icon-192.png', 192, { maskable: false }],
  ['icon-512.png', 512, { maskable: false }],
  ['icon-maskable-512.png', 512, { maskable: true }],
  ['apple-touch-icon.png', 180, { maskable: true }],
];

function attributes(text) {
  const out = {};
  for (const [, name, value] of text.matchAll(/([a-z-]+)="([^"]*)"/g)) out[name] = value;
  return out;
}

function hex(value) {
  const match = /^#([0-9a-f]{6})$/i.exec(value ?? '');
  if (!match) throw new Error(`mark.svg: fill must be a six-digit hex colour, got ${value}`);
  const n = parseInt(match[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const NUMBER = '(-?\\d+(?:\\.\\d+)?)';
const CRESCENT = new RegExp(
  `^M${NUMBER} ${NUMBER}A${NUMBER} ${NUMBER} 0 0 1 ${NUMBER} ${NUMBER}` +
    `A${NUMBER} ${NUMBER} 0 0 0 ${NUMBER} ${NUMBER}Z$`,
);

/**
 * A crescent's two circles, from a path that goes from its left end over the
 * outer arc to its right end and back over the inner one. Both arcs are the
 * shorter way round, a half circle at most, and bend up, so each centre lies on
 * or under the line between the ends, which has to be level.
 */
function crescent(d) {
  const n = (CRESCENT.exec(d ?? '') ?? []).slice(1).map(Number);
  const [x1, y1, r, ry, x2, y2, inner, innerY, x3, y3] = n;
  if (n.length === 0 || r !== ry || inner !== innerY || y1 !== y2 || x1 !== x3 || y1 !== y3) {
    throw new Error(`mark.svg: a path must be one level crescent of two round arcs, got ${d}`);
  }
  const half = (x2 - x1) / 2;
  const cx = x1 + half;
  // The inner arc has to be the flatter one, or there is nothing between the two.
  if (half <= 0 || half > r || inner <= r) throw new Error(`mark.svg: no such crescent: ${d}`);
  const below = (radius) => y1 + Math.sqrt(radius * radius - half * half);
  return { kind: 'crescent', cx, foot: y1, cy: below(r), r, innerCy: below(inner), inner };
}

function points(text) {
  const out = (text ?? '')
    .trim()
    .split(/\s+/)
    .map((pair) => pair.split(',').map(Number));
  if (out.length < 3 || out.some((p) => p.length !== 2 || !p.every(Number.isFinite))) {
    throw new Error(`mark.svg: a polygon needs three "x,y" points or more, got ${text}`);
  }
  return out;
}

/** The mark's shapes, in paint order, in view-box units. */
function parseMark(svg) {
  const body = svg.replace(/<!--[\s\S]*?-->/g, '');
  const view = /viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/.exec(body);
  if (!view || view[1] !== view[2]) throw new Error('mark.svg: needs a square viewBox from 0 0');
  const box = Number(view[1]);
  const shapes = [];
  for (const [, tag, rest] of body.matchAll(/<([a-zA-Z]+)\b([^>]*?)\/?>/g)) {
    if (tag === 'svg') continue;
    const a = attributes(rest);
    if (tag === 'rect') {
      shapes.push({
        kind: 'rect',
        x: Number(a.x ?? 0),
        y: Number(a.y ?? 0),
        width: Number(a.width),
        height: Number(a.height),
        rx: Number(a.rx ?? 0),
        fill: hex(a.fill),
      });
    } else if (tag === 'circle') {
      shapes.push({
        kind: 'circle',
        cx: Number(a.cx),
        cy: Number(a.cy),
        r: Number(a.r),
        fill: hex(a.fill),
      });
    } else if (tag === 'polygon') {
      shapes.push({ kind: 'polygon', points: points(a.points), fill: hex(a.fill) });
    } else if (tag === 'path') {
      shapes.push({ ...crescent(a.d), fill: hex(a.fill) });
    } else {
      throw new Error(`mark.svg: <${tag}> cannot be drawn by make-icons.mjs`);
    }
  }
  const tile = shapes[0];
  if (
    !tile ||
    tile.kind !== 'rect' ||
    tile.x !== 0 ||
    tile.y !== 0 ||
    tile.width !== box ||
    tile.height !== box
  ) {
    throw new Error('mark.svg: the first shape must be a rect covering the whole view box');
  }
  return { box, tile, figure: shapes.slice(1) };
}

/** The box a shape lies in: most samples are outside it, and need no more than this. */
function bounds(shape) {
  if (shape.kind === 'circle' || shape.kind === 'crescent') {
    const { cx, cy, r } = shape;
    return [cx - r, cy - r, cx + r, cy + r];
  }
  if (shape.kind === 'rect') {
    return [shape.x, shape.y, shape.x + shape.width, shape.y + shape.height];
  }
  const xs = shape.points.map(([x]) => x);
  const ys = shape.points.map(([, y]) => y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/** Whether a point is within `r` of a centre, without a square root: this runs millions of times. */
const near = (dx, dy, r) => dx * dx + dy * dy <= r * r;

function inside(shape, x, y) {
  if (shape.kind === 'circle') return near(x - shape.cx, y - shape.cy, shape.r);
  if (shape.kind === 'crescent') {
    return (
      y <= shape.foot &&
      near(x - shape.cx, y - shape.cy, shape.r) &&
      !near(x - shape.cx, y - shape.innerCy, shape.inner)
    );
  }
  if (shape.kind === 'polygon') {
    let within = false;
    for (let i = 0, j = shape.points.length - 1; i < shape.points.length; j = i, i += 1) {
      const xi = shape.points[i][0];
      const yi = shape.points[i][1];
      const xj = shape.points[j][0];
      const yj = shape.points[j][1];
      if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) within = !within;
    }
    return within;
  }
  const { x: left, y: top, width, height, rx } = shape;
  if (x < left || x > left + width || y < top || y > top + height) return false;
  if (rx <= 0) return true;
  const dx = Math.max(left + rx - x, x - (left + width - rx), 0);
  const dy = Math.max(top + rx - y, y - (top + height - rx), 0);
  return near(dx, dy, rx);
}

/** A pixel function for `png`: the mark at `size` pixels. */
function draw({ box, tile, figure }, size, { maskable }) {
  const unit = box / size;
  const centre = box / 2;
  const scale = maskable ? MASKABLE_SCALE : 1;
  const bleed = maskable ? { ...tile, rx: 0 } : tile;
  // The last painted first: the first shape a sample is inside of is the one seen.
  const seen = figure
    .map((shape) => {
      const [x1, y1, x2, y2] = bounds(shape);
      return { shape, x1, y1, x2, y2 };
    })
    .reverse();
  return (px, py) => {
    let r = 0;
    let g = 0;
    let b = 0;
    let covered = 0;
    for (let sy = 0; sy < SAMPLES; sy += 1) {
      for (let sx = 0; sx < SAMPLES; sx += 1) {
        const x = (px + (sx + 0.5) / SAMPLES) * unit;
        const y = (py + (sy + 0.5) / SAMPLES) * unit;
        if (!inside(bleed, x, y)) continue;
        // The figure is sampled in its own coordinates, shrunk around the centre.
        const fx = centre + (x - centre) / scale;
        const fy = centre + (y - centre) / scale;
        let colour = tile.fill;
        for (let i = 0; i < seen.length; i += 1) {
          const { shape, x1, y1, x2, y2 } = seen[i];
          if (fx < x1 || fx > x2 || fy < y1 || fy > y2 || !inside(shape, fx, fy)) continue;
          colour = shape.fill;
          break;
        }
        r += colour[0];
        g += colour[1];
        b += colour[2];
        covered += 1;
      }
    }
    if (covered === 0) return [0, 0, 0, 0];
    const alpha = Math.round((covered / (SAMPLES * SAMPLES)) * 255);
    return [Math.round(r / covered), Math.round(g / covered), Math.round(b / covered), alpha];
  };
}

function crc32(buffer) {
  let crc = ~0;
  for (const byte of buffer) {
    crc ^= byte;
    for (let i = 0; i < 8; i += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return ~crc >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * (size * 4 + 1)] = 0; // filter: none
    for (let x = 0; x < size; x += 1) {
      const [r, g, b, a] = pixel(x, y);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r;
      raw[o + 1] = g;
      raw[o + 2] = b;
      raw[o + 3] = a;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** An ICO file whose images are the given PNGs (`[size, bytes]`), in order. */
function ico(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + 16 * images.length;
  for (const [size, data] of images) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size; // width
    entry[1] = size >= 256 ? 0 : size; // height
    entry[2] = 0; // no palette
    entry[3] = 0; // reserved
    entry.writeUInt16LE(1, 4); // colour planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    offset += data.length;
    entries.push(entry);
  }
  return Buffer.concat([header, ...entries, ...images.map(([, data]) => data)]);
}

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

const check = process.argv.includes('--check');
const svg = readFileSync(SOURCE);
const mark = parseMark(svg.toString('utf8'));
const manifest = { source: sha256(svg), script: sha256(readFileSync(SCRIPT)), icons: {} };
mkdirSync(OUT, { recursive: true });
let stale = 0;
for (const [name, size, options] of ICONS) {
  const image = png(size, draw(mark, size, options));
  manifest.icons[name] = sha256(image);
  const path = join(OUT, name);
  if (check) {
    let committed = null;
    try {
      committed = readFileSync(path);
    } catch {
      // Missing counts as stale.
    }
    if (committed === null || !committed.equals(image)) {
      stale += 1;
      process.stdout.write(`stale ${name}: run node scripts/make-icons.mjs\n`);
    }
  } else {
    writeFileSync(path, image);
    process.stdout.write(`wrote ${name}\n`);
  }
}
const favicon = ico(
  FAVICON_SIZES.map((size) => [size, png(size, draw(mark, size, { maskable: false }))]),
);
manifest.favicon = sha256(favicon);
if (check) {
  let committed = null;
  try {
    committed = readFileSync(FAVICON);
  } catch {
    // Missing counts as stale.
  }
  if (committed === null || !committed.equals(favicon)) {
    stale += 1;
    process.stdout.write('stale favicon.ico: run node scripts/make-icons.mjs\n');
  }
} else {
  writeFileSync(FAVICON, favicon);
  process.stdout.write('wrote favicon.ico\n');
}
const recorded = `${JSON.stringify(manifest, null, 2)}\n`;
if (check) {
  let committed = null;
  try {
    committed = readFileSync(MANIFEST, 'utf8');
  } catch {
    // Missing counts as stale.
  }
  if (committed !== recorded) {
    stale += 1;
    process.stdout.write('stale make-icons.manifest.json: run node scripts/make-icons.mjs\n');
  }
} else {
  writeFileSync(MANIFEST, recorded);
  process.stdout.write('wrote make-icons.manifest.json\n');
}
if (stale > 0) process.exit(1);
