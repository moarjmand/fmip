import { cardBandColours, contrast, looksLikeDefault } from '@/lib/band-colour';
import { BRAND_COLOURS, MARK_COLOURS, NIGHT_COLOURS } from '@/lib/brand-colours';

/**
 * The social cards' team colours (T-2140): how a club's own colour (D-218,
 * frozen in the post's payload) becomes the paint of its badge, its half of
 * the card and its share of the model's bar. Pure, so a spec computes every
 * contrast. A club without a colour, or with a placeholder (D-420), is the
 * Night slate; two clubs too alike to tell apart leave the away side neutral
 * in the bar and the halves, while each badge keeps its own colour and code.
 */

const GROUND = NIGHT_COLOURS.canvas;
const MUTED = NIGHT_COLOURS['text-muted'];
const SAFFRON = NIGHT_COLOURS.accent;
const SLATE = NIGHT_COLOURS.border;
const HEX = /^#[0-9a-f]{6}$/;

/** The draw's share of the bar: the mark's own draw bar, a neutral between the two clubs. */
export const DRAW_FILL = MARK_COLOURS.night.draw;
/** Below this distance (CIE76, Lab) two fills read as one colour in a feed. */
export const CLOSE_COLOURS = 25;
/** A fill under this contrast on the Night ground gets an edge so its shape is seen. */
export const EDGE_CONTRAST = 3;
/** How much of a club's colour the half of a card holds at most. */
export const WASH_MAX = 0.34;
/** Text on a washed half (muted words, the saffron eyebrow) keeps at least this. */
export const WASH_TEXT_CONTRAST = 4.6;

export interface SocialPaint {
  fill: string;
  text: string;
  /** False for the slate: no colour held, or one that looks like a placeholder. */
  known: boolean;
}

export interface SocialSides {
  home: SocialPaint;
  away: SocialPaint;
  /** True when the two fills are too alike: the away side is neutral outside its badge. */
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

/** A club's paint: its colour with readable text on it (the club band's rule), or the slate. */
export function socialPaint(colour: string | null | undefined): SocialPaint {
  const known =
    colour !== null && colour !== undefined && HEX.test(colour) && !looksLikeDefault(colour);
  return { ...cardBandColours(known ? colour : null), known };
}

/** The ground of a club's half: its colour mixed into Night as far as the words on it allow. */
export function washOf(paint: SocialPaint): string {
  if (!paint.known) return SLATE;
  for (let t = WASH_MAX; t > 0.04; t -= 0.02) {
    const c = mix(GROUND, paint.fill, t);
    if (
      contrast(c, MUTED) >= WASH_TEXT_CONTRAST &&
      contrast(c, SAFFRON) >= WASH_TEXT_CONTRAST &&
      contrast(c, BRAND_COLOURS['on-accent']) >= WASH_TEXT_CONTRAST
    ) {
      return c;
    }
  }
  return GROUND;
}

/** Whether a fill needs an edge to be seen on the Night ground. */
export const needsEdge = (fill: string): boolean => contrast(fill, GROUND) < EDGE_CONTRAST;

/** Whether a fill is too near the Night ground for even a rule in it to be seen. */
export const isFaint = (fill: string): boolean => contrast(fill, GROUND) < 1.6;

/** Both clubs' paints and what the card draws with them. */
export function socialSides(
  homeColour: string | null | undefined,
  awayColour: string | null | undefined,
): SocialSides {
  const home = socialPaint(homeColour);
  const away = socialPaint(awayColour);
  const close = home.known && away.known && colourDistance(home.fill, away.fill) < CLOSE_COLOURS;
  const neutral: SocialPaint = { fill: MUTED, text: BRAND_COLOURS.text, known: true };
  const awayOutside = close ? neutral : away;
  return {
    home,
    away,
    close,
    bar: { home: home.fill, draw: DRAW_FILL, away: awayOutside.fill },
    wash: { home: washOf(home), away: washOf(awayOutside) },
  };
}
