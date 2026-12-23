import { PAPER } from './tokens.ts';

/**
 * The clips' team colours (T-1935), as the social cards ink them (T-2215,
 * T-2216): how a club's own colour, frozen in the props, becomes the ink of
 * its name, its steps and its squares on the light ground. `packages/*` may
 * not import from `apps/web`, so the pure maths of
 * `apps/web/src/lib/social-card-colours.ts` and `band-colour.ts` is written
 * here a second time, value for value.
 *
 * A club without a colour, with a placeholder or with no hue is the page's
 * own ink; two clubs too alike to tell apart leave the away side in it.
 */

const GROUND = PAPER.canvas;
const INK = PAPER.text;
const GREY = PAPER['text-muted'];
const HEX = /^#[0-9a-f]{6}$/;

/** Below this distance (CIE76, Lab) two inks read as one colour in a feed. */
export const CLOSE_COLOURS = 25;
/** Every word and line in a club's ink keeps at least this on the ground (WCAG AA). */
export const INK_CONTRAST = 4.5;
/** A colour with less of a hue than this is a grey: the page's ink says it better. */
export const GREY_CHROMA = 12;

export interface Sides {
  home: string;
  away: string;
  draw: string;
  /** True when the away side does not hold its own colour, the two being too alike. */
  close: boolean;
}

const channels = (hex: string): [number, number, number] =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];

/** `a` moved `t` (0 to 1) of the way to `b`. */
export function mix(a: string, b: string, t: number): string {
  const to = channels(b);
  return `#${channels(a)
    .map((c, i) =>
      Math.round(c * (1 - t) + to[i]! * t)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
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

/** A pure primary or secondary: a placeholder rather than a club's colour (D-420). */
export function looksLikeDefault(colour: string): boolean {
  if (!HEX.test(colour)) return false;
  const values = channels(colour);
  const pure = values.every((c) => c === 0 || c === 255);
  const sum = values.reduce((a, b) => a + b, 0);
  return pure && sum !== 0 && sum !== 3 * 255;
}

/** The draw's squares: a neutral between the two clubs, lighter than either. */
export const DRAW_FILL = mix(GREY, GROUND, 0.5);

function toLab(hex: string): [number, number, number] {
  const [r, g, b] = channels(hex).map((c) => {
    const s = c / 255;
    return s > 0.04045 ? ((s + 0.055) / 1.055) ** 2.4 : s / 12.92;
  }) as [number, number, number];
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047);
  const y = f(r * 0.2126 + g * 0.7152 + b * 0.0722);
  const z = f((r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/** The distance between two `#rrggbb` colours in Lab (CIE76). */
export function colourDistance(a: string, b: string): number {
  const p = toLab(a);
  const q = toLab(b);
  return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
}

/** `#rrggbb` with its lightness lowered by `by` (0 to 1), its hue and saturation kept: a sky blue goes blue, not grey. */
export function deepen(hex: string, by: number): string {
  const [r, g, b] = channels(hex).map((c) => c / 255) as [number, number, number];
  const hi = Math.max(r, g, b);
  const lo = Math.min(r, g, b);
  const l = (hi + lo) / 2;
  const s = hi === lo ? 0 : (hi - lo) / (1 - Math.abs(2 * l - 1));
  const to = Math.max(0, l - by);
  const spread = s * (1 - Math.abs(2 * to - 1));
  // Each channel keeps its place between the lowest and the highest.
  const at = (c: number) => to - spread / 2 + (hi === lo ? 0 : ((c - lo) / (hi - lo)) * spread);
  return `#${[r, g, b]
    .map((c) =>
      Math.round(at(c) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

/** A club's ink: its colour, darkened until it reads on the ground; `null` when it holds none. */
export function clubInk(colour: string | null | undefined): string | null {
  if (colour === null || colour === undefined || !HEX.test(colour) || looksLikeDefault(colour))
    return null;
  const [, a, b] = toLab(colour);
  if (Math.hypot(a, b) < GREY_CHROMA) return null;
  let ink = colour;
  for (let step = 1; contrast(ink, GROUND) < INK_CONTRAST; step += 1)
    ink = deepen(colour, step * 0.02);
  return ink;
}

/** Both clubs' inks and the draw's grey. */
export function sidesOf(
  homeColour: string | null | undefined,
  awayColour: string | null | undefined,
): Sides {
  const home = clubInk(homeColour) ?? INK;
  const own = clubInk(awayColour);
  if (own !== null && colourDistance(home, own) >= CLOSE_COLOURS)
    return { home, away: own, draw: DRAW_FILL, close: false };
  return {
    home,
    away: colourDistance(home, INK) >= CLOSE_COLOURS ? INK : GREY,
    draw: DRAW_FILL,
    close: own !== null,
  };
}
