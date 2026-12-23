import { describe, expect, it } from 'vitest';
import { contrast } from '@/lib/band-colour';
import { BRAND_COLOURS } from '@/lib/brand-colours';
import {
  CLOSE_COLOURS,
  DRAW_FILL,
  INK_CONTRAST,
  clubInk,
  colourDistance,
  deepen,
  mix,
  socialSides,
} from './social-card-colours';

/** T-2140, T-2215: the clubs' colours on the social cards. Every contrast is computed, none assumed. */

const INK = BRAND_COLOURS.text;
const GREY = BRAND_COLOURS['text-muted'];
const KITS = [
  '#ef0107',
  '#fdb913',
  '#0057b8',
  '#8ac3ee',
  '#6cabdd',
  '#034694',
  '#7a263a',
  '#00a650',
  '#f5f500',
];

describe('a club’s ink', () => {
  it('reads on the light ground, whatever the kit (WCAG AA)', () => {
    for (const kit of KITS) {
      const ink = clubInk(kit);
      expect(ink, kit).not.toBeNull();
      expect(contrast(ink!, BRAND_COLOURS.canvas), kit).toBeGreaterThanOrEqual(INK_CONTRAST);
    }
  });

  it('keeps a colour that already reads, and the hue of one that does not', () => {
    expect(clubInk('#0057b8')).toBe('#0057b8');
    // Sky blue goes to a blue, not a grey: its blue stays well above its red.
    const sky = clubInk('#8ac3ee')!;
    expect(parseInt(sky.slice(5, 7), 16) - parseInt(sky.slice(1, 3), 16)).toBeGreaterThan(90);
    expect(deepen('#808080', 0.1)).toBe('#676767');
  });

  it('is none for no colour, a malformed one, a placeholder (D-420) and a kit with no hue', () => {
    for (const colour of [null, undefined, '', 'red', '#FFF', '#EF0107', '#0000ff', '#ffffff'])
      expect(clubInk(colour), String(colour)).toBeNull();
    expect(clubInk('#241f20')).toBeNull();
  });

  it('mixes linearly between two colours', () => {
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(mix('#102030', '#102030', 0.3)).toBe('#102030');
  });
});

describe('two clubs side by side', () => {
  it('draws each in its own ink, the draw in the neutral', () => {
    expect(socialSides('#7a263a', '#0057b8')).toEqual({
      home: '#7a263a',
      away: '#0057b8',
      draw: DRAW_FILL,
      close: false,
    });
  });

  it('leaves the away side in the page’s ink when the two are too alike', () => {
    expect(colourDistance('#ba0c2f', '#c8102e')).toBeLessThan(CLOSE_COLOURS);
    expect(socialSides('#ba0c2f', '#c8102e')).toMatchObject({
      home: '#ba0c2f',
      away: INK,
      close: true,
    });
  });

  it('never draws the two sides, or a side and the draw, alike', () => {
    for (const home of [...KITS, null, '#ffffff', '#241f20'])
      for (const away of [...KITS, null, '#ffffff', '#241f20']) {
        const sides = socialSides(home, away);
        const name = `${home} v ${away}`;
        expect(colourDistance(sides.home, sides.away), name).toBeGreaterThanOrEqual(CLOSE_COLOURS);
        expect(colourDistance(sides.home, sides.draw), name).toBeGreaterThanOrEqual(CLOSE_COLOURS);
        expect(colourDistance(sides.away, sides.draw), name).toBeGreaterThanOrEqual(CLOSE_COLOURS);
        for (const ink of [sides.home, sides.away])
          expect(contrast(ink, BRAND_COLOURS.canvas), name).toBeGreaterThanOrEqual(INK_CONTRAST);
      }
    expect(socialSides(null, null)).toMatchObject({ home: INK, away: GREY, close: false });
  });
});
