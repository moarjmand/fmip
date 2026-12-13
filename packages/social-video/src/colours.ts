import { NIGHT } from './tokens.ts';

/**
 * The clips' team colours (T-1935), as the social cards paint them (T-2140):
 * how a club's own colour, frozen in the props, becomes the paint of its
 * mark, its half of the frame and its share of the model's bar. `packages/*`
 * may not import from `apps/web`, so the pure maths of
 * `apps/web/src/lib/social-card-colours.ts` and `band-colour.ts` is written
 * here a second time, value for value.
 *
 * A club without a colour, or with a placeholder, is the Night slate; two
 * clubs too alike to tell apart leave the away side neutral in the bar and
 * the halves, while each mark keeps its own colour and code.
 */

const GROUND = NIGHT.canvas;
const MUTED = NIGHT['text-muted'];
const SAFFRON = NIGHT.accent;
const SLATE = NIGHT.border;
/** The light brand's ink and its text on an accent, the two texts a club colour may carry. */
const INK = '#121518';
const WHITE = '#ffffff';
const HEX = /^#[0-9a-f]{6}$/;

/** The draw's share of the bar: a neutral between the two clubs. */
export const DRAW_FILL = '#56616b';
/** Below this distance (CIE76, Lab) two fills read as one colour in a feed. */
export const CLOSE_COLOURS = 25;
/** A fill under this contrast on the Night ground gets an edge so its shape is seen. */
export const EDGE_CONTRAST = 3;
/** How much of a club's colour the half of a frame holds at most. */
export const WASH_MAX = 0.34;
/** Text on a washed half (muted words, the saffron eyebrow) keeps at least this. */
export const WASH_TEXT_CONTRAST = 4.6;
const BAND_MIN_CONTRAST = 4.5;
const BAND_DARKEN_STEP = 0.05;

export interface Paint {
  fill: string;
  text: string;
  /** False for the slate: no colour held, or one that looks like a placeholder. */
  known: boolean;
}

export interface Sides {
  home: Paint;
  away: Paint;
  /** True when the two fills are too alike: the away side is neutral outside its mark. */
  close: boolean;
  /** The fills of the bar's three segments and of their swatches. */
  bar: { home: string; draw: string; away: string };
  /** The grounds of the two halves. */
  wash: { home: string; away: string };
}

const channels = (hex: string): [number, number, number] =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

const toHex = (values: number[]): string =>
  `#${values
    .map((c) =>
      Math.round(Math.max(0, Math.min(255, c)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;

/** `a` moved `t` (0 to 1) of the way to `b`. */
export function mix(a: string, b: string, t: number): string {
  const to = channels(b);
  return toHex(channels(a).map((c, i) => c * (1 - t) + to[i]! * t));
}

export function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The WCAG contrast ratio of two `#rrggbb` colours. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

function lab(hex: string): [number, number, number] {
  const [r, g, b] = channels(hex).map((c) => {
    const s = c / 255;
    return s > 0.04045 ? ((s + 0.055) / 1.055) ** 2.4 : s / 12.92;
  }) as [number, number, number];
  const f = (t: number): number => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047);
  const y = f(r * 0.2126 + g * 0.7152 + b * 0.0722);
  const z = f((r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/** The distance between two `#rrggbb` colours in Lab (CIE76). */
export function colourDistance(a: string, b: string): number {
  const p = lab(a);
  const q = lab(b);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/** A pure primary or secondary: a placeholder rather than a club's colour (D-420). */
export function looksLikeDefault(colour: string): boolean {
  if (!HEX.test(colour)) return false;
  const values = channels(colour);
  const pure = values.every((c) => c === 0 || c === 255);
  const sum = values.reduce((a, b) => a + b, 0);
  return pure && sum !== 0 && sum !== 3 * 255;
}

/** A club colour with readable text on it, darkened until white reads if neither text does. */
function band(colour: string): { fill: string; text: string } {
  const onWhite = contrast(colour, WHITE);
  const onInk = contrast(colour, INK);
  if (Math.max(onWhite, onInk) >= BAND_MIN_CONTRAST)
    return { fill: colour, text: onWhite >= onInk ? WHITE : INK };
  for (let step = 1; step * BAND_DARKEN_STEP <= 1; step += 1) {
    const fill = mix(colour, '#000000', step * BAND_DARKEN_STEP);
    if (contrast(fill, WHITE) >= BAND_MIN_CONTRAST) return { fill, text: WHITE };
  }
  return { fill: '#000000', text: WHITE };
}

/** A club's paint: its colour with readable text on it, or the slate. */
export function paintOf(colour: string | null | undefined): Paint {
  const hex = typeof colour === 'string' ? colour.toLowerCase() : null;
  const known = hex !== null && HEX.test(hex) && !looksLikeDefault(hex);
  return known ? { ...band(hex), known } : { fill: SLATE, text: NIGHT.text, known };
}

/** The ground of a club's half: its colour mixed into Night as far as the words on it allow. */
export function washOf(paint: Paint): string {
  if (!paint.known) return SLATE;
  for (let t = WASH_MAX; t > 0.04; t -= 0.02) {
    const c = mix(GROUND, paint.fill, t);
    if (
      contrast(c, MUTED) >= WASH_TEXT_CONTRAST &&
      contrast(c, SAFFRON) >= WASH_TEXT_CONTRAST &&
      contrast(c, WHITE) >= WASH_TEXT_CONTRAST
    )
      return c;
  }
  return GROUND;
}

/** Whether a fill needs an edge to be seen on the Night ground. */
export const needsEdge = (fill: string): boolean => contrast(fill, GROUND) < EDGE_CONTRAST;

/** Whether a fill is too near the Night ground for even a rule in it to be seen. */
export const isFaint = (fill: string): boolean => contrast(fill, GROUND) < 1.6;

/** Both clubs' paints and what a frame draws with them. */
export function sidesOf(
  homeColour: string | null | undefined,
  awayColour: string | null | undefined,
): Sides {
  const home = paintOf(homeColour);
  const away = paintOf(awayColour);
  const close = home.known && away.known && colourDistance(home.fill, away.fill) < CLOSE_COLOURS;
  const neutral: Paint = { fill: MUTED, text: INK, known: true };
  const awayOutside = close ? neutral : away;
  return {
    home,
    away,
    close,
    bar: { home: home.fill, draw: DRAW_FILL, away: awayOutside.fill },
    wash: { home: washOf(home), away: washOf(awayOutside) },
  };
}
