import { describe, expect, it } from 'vitest';
import { contrast } from '@/lib/band-colour';
import { NIGHT_COLOURS } from '@/lib/brand-colours';
import {
  CLOSE_COLOURS,
  DRAW_FILL,
  WASH_TEXT_CONTRAST,
  colourDistance,
  mix,
  needsEdge,
  socialPaint,
  socialSides,
  washOf,
} from './social-card-colours';

/** T-2140: the clubs' colours on the social cards. Every contrast is computed, none assumed. */

const KITS = [
  '#ef0107',
  '#241f20',
  '#ffffff',
  '#000000',
  '#fdb913',
  '#0057b8',
  '#8ac3ee',
  '#6cabdd',
  '#034694',
  '#7a263a',
  '#00a650',
  '#f5f500',
];

describe('a club’s paint', () => {
  it('keeps the code readable on every badge (WCAG AA)', () => {
    for (const kit of KITS) {
      const paint = socialPaint(kit);
      expect(paint.known, kit).toBe(true);
      expect(contrast(paint.fill, paint.text), kit).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('is the slate for no colour, a malformed one and a placeholder (D-420)', () => {
    for (const colour of [null, undefined, '', 'red', '#FFF', '#EF0107', '#0000ff', '#ff0000']) {
      const paint = socialPaint(colour);
      expect(paint, String(colour)).toEqual({
        fill: NIGHT_COLOURS.border,
        text: NIGHT_COLOURS.text,
        known: false,
      });
    }
  });
});

describe('the halves', () => {
  it('keep the words on them readable: ink, muted and the saffron eyebrow', () => {
    for (const kit of [...KITS, null]) {
      const wash = washOf(socialPaint(kit));
      expect(contrast(wash, NIGHT_COLOURS.text), String(kit)).toBeGreaterThanOrEqual(
        WASH_TEXT_CONTRAST,
      );
      if (kit === null) continue;
      expect(contrast(wash, NIGHT_COLOURS['text-muted']), kit).toBeGreaterThanOrEqual(
        WASH_TEXT_CONTRAST,
      );
      expect(contrast(wash, NIGHT_COLOURS.accent), kit).toBeGreaterThanOrEqual(WASH_TEXT_CONTRAST);
    }
  });

  it('mixes linearly between two colours', () => {
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(mix('#102030', '#102030', 0.3)).toBe('#102030');
  });
});

describe('two clubs side by side', () => {
  it('paints each side of the bar in its own colour, the draw in the neutral', () => {
    const sides = socialSides('#ef0107', '#0057b8');
    expect(sides.close).toBe(false);
    // The fills are the badges' own (a colour may be darkened a step so its code reads).
    expect(sides.bar).toEqual({ home: sides.home.fill, draw: DRAW_FILL, away: sides.away.fill });
    expect(sides.bar.away).toBe('#0057b8');
  });

  it('leaves the away side neutral when the two are too alike, the badges keeping their colours', () => {
    expect(colourDistance('#ba0c2f', '#c8102e')).toBeLessThan(CLOSE_COLOURS);
    const sides = socialSides('#ba0c2f', '#c8102e');
    expect(sides.close).toBe(true);
    expect(sides.away.fill).toBe('#c8102e');
    expect(sides.bar.away).toBe(NIGHT_COLOURS['text-muted']);
    expect(sides.bar.home).toBe('#ba0c2f');
    expect(sides.wash.away).not.toBe(sides.wash.home);
  });

  it('never calls two slates alike: an unknown side is not a colour', () => {
    expect(socialSides(null, null).close).toBe(false);
    expect(socialSides(null, '#ef0107').close).toBe(false);
  });

  it('edges a segment too dark to be seen on Night, and not a bright one', () => {
    expect(needsEdge('#241f20')).toBe(true);
    expect(needsEdge('#000000')).toBe(true);
    expect(needsEdge('#ffffff')).toBe(false);
    expect(needsEdge('#fdb913')).toBe(false);
  });
});
