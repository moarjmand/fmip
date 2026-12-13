import { describe, expect, it } from 'vitest';
import {
  CLOSE_COLOURS,
  DRAW_FILL,
  WASH_TEXT_CONTRAST,
  colourDistance,
  contrast,
  looksLikeDefault,
  mix,
  needsEdge,
  paintOf,
  sidesOf,
  washOf,
} from './colours.ts';
import { NIGHT } from './tokens.ts';

// The cards' colour rules (T-2140), written a second time for the clips.
describe("the clips' team colours", () => {
  it('computes contrast and distance as the standards define them', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#777777', '#777777')).toBe(1);
    expect(colourDistance('#ffffff', '#000000')).toBeCloseTo(100, 0);
    expect(colourDistance('#ff0000', '#ff0000')).toBe(0);
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
  });

  it("keeps a club's colour with the text that reads on it", () => {
    expect(paintOf('#1d4e9e')).toEqual({ fill: '#1d4e9e', text: '#ffffff', known: true });
    expect(paintOf('#f5d21c')).toEqual({ fill: '#f5d21c', text: '#121518', known: true });
    for (const colour of ['#1d4e9e', '#f5d21c', '#c8102e', '#ffffff', '#000000', '#7a7a7a']) {
      const paint = paintOf(colour);
      expect(contrast(paint.fill, paint.text), colour).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('paints the slate for no colour, a malformed one or a placeholder', () => {
    const slate = { fill: NIGHT.border, text: NIGHT.text, known: false };
    for (const colour of [
      null,
      undefined,
      '',
      'red',
      '#fff',
      '#F5D21C',
      '#0000ff',
      '#ff0000',
      '#00ffff',
    ])
      expect(paintOf(colour), String(colour)).toEqual(slate);
    expect(looksLikeDefault('#0000ff')).toBe(true);
    // Black and white are real kits.
    expect(paintOf('#000000').known).toBe(true);
    expect(paintOf('#ffffff').known).toBe(true);
  });

  it('washes a half only as far as the words on it stay readable', () => {
    for (const colour of ['#1d4e9e', '#f5d21c', '#c8102e', '#ffffff', '#00a651']) {
      const wash = washOf(paintOf(colour));
      for (const ink of [NIGHT['text-muted'], NIGHT.accent, '#ffffff'])
        expect(contrast(wash, ink), `${colour} ${ink}`).toBeGreaterThanOrEqual(WASH_TEXT_CONTRAST);
    }
    expect(washOf(paintOf(null))).toBe(NIGHT.border);
  });

  it('paints the bar in the two colours with the draw neutral', () => {
    const sides = sidesOf('#c8102e', '#1d4e9e');
    expect(sides.close).toBe(false);
    expect(sides.bar).toEqual({ home: '#c8102e', draw: DRAW_FILL, away: '#1d4e9e' });
    expect(sidesOf(null, null).bar).toEqual({
      home: NIGHT.border,
      draw: DRAW_FILL,
      away: NIGHT.border,
    });
  });

  it('leaves the away side neutral outside its mark when the two colours are too alike', () => {
    expect(colourDistance('#c8102e', '#d0112b')).toBeLessThan(CLOSE_COLOURS);
    const sides = sidesOf('#c8102e', '#d0112b');
    expect(sides.close).toBe(true);
    expect(sides.away.fill).toBe('#d0112b');
    expect(sides.bar.away).toBe(NIGHT['text-muted']);
    expect(sides.wash.away).not.toBe(sides.wash.home);
    // Two clubs without a colour are not "alike": both are the slate.
    expect(sidesOf(null, null).close).toBe(false);
  });

  it('edges a fill that the Night ground would swallow', () => {
    expect(needsEdge('#000000')).toBe(true);
    expect(needsEdge(NIGHT.border)).toBe(true);
    expect(needsEdge('#f5d21c')).toBe(false);
  });
});
