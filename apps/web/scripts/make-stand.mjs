// Draws the home page's stand (T-2400, D-630) from numbers: the seats on their
// arcs, the few that are lit, the slogan in the same dots, and the ball that
// marks the header's current entry.
//
//   node scripts/make-stand.mjs           write the drawings under src/app/brand
//   node scripts/make-stand.mjs --check   exit 1 if a committed drawing differs
//
// The seats and the slogan are masks: white dots on nothing, their opacity the
// only thing that says anything. The colour is the theme's, given by
// `globals.css`, so one file serves Day, Night and more contrast. Only a page
// that draws the stand downloads them.
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'app', 'brand');

/** The site's slogan. `lib/brand.ts` holds the same words; `home-stand.spec.tsx` compares them. */
export const SLOGAN = ['WHERE FOOTBALL', 'THINKS TOGETHER'];

const round = (n) => Math.round(n * 2) / 2;

/** Dots of one kind as one path, each written from the one before it, which keeps the file small. */
function path(dots) {
  let [x, y] = [0, 0];
  return dots
    .map(([px, py]) => {
      const step = `m${round(px - x)} ${round(py - y)}h0`;
      [x, y] = [x + round(px - x), y + round(py - y)];
      return step;
    })
    .join('');
}

const svg = (width, height, stroke, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}"><g fill="none" stroke="#fff" stroke-width="${stroke}" stroke-linecap="round">${body}</g></svg>\n`;

/**
 * The seats: rows of dots on arcs round the logo, brightest beside it and
 * almost gone under the words. `lit` are the few seats in the brand's saffron.
 * On a wide screen the words are on one side of the logo (`quiet` px from the
 * middle); on a phone they are in one line under it.
 */
export function seats({ width, height, radius, gap, lift, half, reach, quiet, phone }) {
  const [middle, centre] = [width / 2, height + radius - lift];
  const shades = new Map();
  const lit = [];
  let seed = 23;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let row = 0; row < 60; row += 1) {
    const r = radius + row * gap;
    for (let angle = -1.5; angle <= 1.5; angle += gap / r) {
      const [x, y] = [middle + Math.sin(angle) * r, centre - Math.cos(angle) * r];
      if (x < 0 || x > width || y < 2 || y > height - 2) continue;
      const away = Math.abs(x - middle);
      const underWords = phone ? y > height - 36 && away < quiet + 12 : x < middle - quiet;
      // On a phone the search and the Menu stand on the seats: none is lit behind them.
      const underTool = phone && away > 132 && away < 180 && y > 8 && y < 48;
      let shade = 0.08;
      if (!underWords) {
        if (
          away > half + 6 &&
          away < half + (phone ? reach : 170) &&
          !underTool &&
          random() < (phone ? 0.05 : 0.04)
        ) {
          lit.push([x, y]);
          continue;
        }
        const glow = Math.min(1, (away - half) / (phone ? 26 : 60)) * (1 - (away - half) / reach);
        shade = away < half ? 0.1 : Math.max(0.1, 0.62 * glow);
        shade = Math.round(shade * 12) / 12;
      }
      const key = shade.toFixed(2);
      shades.set(key, [...(shades.get(key) ?? []), [x, y]]);
    }
  }
  const body = [...shades].map(([o, dots]) => `<path opacity="${o}" d="${path(dots)}"/>`).join('');
  return {
    seats: svg(width, height, phone ? 2.7 : 3.4, body),
    lit: svg(width, height, phone ? 3.1 : 4, `<path d="${path(lit)}"/>`),
  };
}

/** The letters the slogan needs, 5 dots wide and 7 high, a row a number. */
const LETTERS = {
  A: [14, 17, 17, 31, 17, 17, 17],
  B: [30, 17, 17, 30, 17, 17, 30],
  E: [31, 16, 16, 30, 16, 16, 31],
  F: [31, 16, 16, 30, 16, 16, 16],
  G: [14, 17, 16, 23, 17, 17, 14],
  H: [17, 17, 17, 31, 17, 17, 17],
  I: [14, 4, 4, 4, 4, 4, 14],
  K: [17, 18, 20, 24, 20, 18, 17],
  L: [16, 16, 16, 16, 16, 16, 31],
  N: [17, 25, 25, 21, 19, 19, 17],
  O: [14, 17, 17, 17, 17, 17, 14],
  R: [30, 17, 17, 30, 20, 18, 17],
  S: [15, 16, 16, 14, 1, 1, 30],
  T: [31, 4, 4, 4, 4, 4, 4],
  W: [17, 17, 17, 21, 21, 27, 17],
};

/** Lines of words in dots, 2.5 dots apart. */
export function words(lines) {
  const dots = [];
  let width = 0;
  lines.forEach((line, row) => {
    let x = 0;
    for (const letter of line) {
      LETTERS[letter]?.forEach((bits, y) => {
        for (let i = 0; i < 5; i += 1)
          if (bits & (16 >> i)) dots.push([x + i + 0.5, row * 9.5 + y + 0.5]);
      });
      x += letter === ' ' ? 4 : 6;
    }
    width = Math.max(width, x - 1);
  });
  return svg(width, lines.length * 9.5 - 2.5, 0.84, `<path d="${path(dots)}"/>`);
}

/** The ball on the header's line, small: white in ink lines, one drawing for Day and Night. */
const BALL =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-100 -100 200 200"><circle r="96" fill="#fff"/><path d="M-.4-39.6 0-98.7M41.5-9.1l52.8-19.1M25.7 41.9l32 40.4M-26.1 41.9l-31.6 40.4M-41.7-9.1l-52.6-19.1" fill="none" stroke="#121518" stroke-width="13"/><path d="M0-45.3 45.9-12 28.4 41.9h-56.8L-45.9-12Z" fill="#121518"/><circle r="93" fill="none" stroke="#2ba29d" stroke-width="14"/></svg>\n';

/** The light at the logo's foot: turquoise, a seventh of it at most, gone 620px to either side. */
const GLOW =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1240 104" preserveAspectRatio="none"><radialGradient id="g" gradientUnits="userSpaceOnUse" r="1" cx="0" cy="0" gradientTransform="translate(620 104) scale(620 104)"><stop stop-color="#fff" stop-opacity=".14"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient><path fill="url(#g)" d="M0 0h1240v104H0z"/></svg>\n';

export function drawings() {
  const wide = seats({
    width: 2000,
    height: 104,
    radius: 620,
    gap: 9.5,
    lift: 12,
    half: 150,
    reach: 230,
    quiet: 330,
    phone: false,
  });
  const phone = seats({
    width: 1024,
    height: 84,
    radius: 210,
    gap: 7.5,
    lift: 26,
    half: 92,
    reach: 190,
    quiet: 172,
    phone: true,
  });
  return {
    'ball.svg': BALL,
    'glow.svg': GLOW,
    'seats-phone.svg': phone.seats,
    'seats-phone-lit.svg': phone.lit,
    'seats-wide.svg': wide.seats,
    'seats-wide-lit.svg': wide.lit,
    'slogan-line.svg': words([SLOGAN.join(' ')]),
    'slogan-two.svg': words(SLOGAN),
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  let stale = 0;
  for (const [name, text] of Object.entries(drawings())) {
    const file = join(OUT, name);
    if (!check) writeFileSync(file, text);
    else if (readFileSync(file, 'utf8') !== text) {
      stale += 1;
      console.error(`${name} differs: run node scripts/make-stand.mjs`);
    }
  }
  process.exit(stale === 0 ? 0 : 1);
}
