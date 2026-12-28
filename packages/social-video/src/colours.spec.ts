import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CLOSE_COLOURS,
  DRAW_FILL,
  INK_CONTRAST,
  clubInk,
  colourDistance,
  contrast,
  looksLikeDefault,
  mix,
  sidesOf,
} from './colours.ts';
import * as logo from './logo.ts';
import { LOGO_DAY, PAPER } from './tokens.ts';

const web = (file: string): string =>
  readFileSync(new URL(`../../../apps/web/src/lib/${file}`, import.meta.url), 'utf8');

// The cards' colour rules (T-2140, T-2215), written a second time for the clips.
describe("the clips' team colours", () => {
  it("carry the logo's Day colours and the pages' own paths, value for value (T-2414)", () => {
    const source = web('brand-colours.ts');
    const day = source.slice(source.indexOf('LOGO_COLOURS'), source.indexOf('night: {\n    mark'));
    for (const [name, value] of Object.entries(LOGO_DAY)) {
      expect(day, name).toMatch(new RegExp(`'?${name}'?: '${value}'`));
    }
    const drawing = web('../components/brand-logo.tsx');
    const { LOGO_BOX, ...paths } = logo;
    expect(Object.keys(paths)).toHaveLength(11);
    for (const [name, d] of Object.entries(paths)) expect(drawing, name).toContain(`'${d}'`);
    expect(drawing).toContain(`const VIEW_BOX = '${LOGO_BOX.viewBox}';`);
  });

  it('follow the cards: the same rule bodies as the web app holds', () => {
    const plain = (text: string) => text.replace(/BRAND_COLOURS/g, 'PAPER').replace(/\s+/g, ' ');
    const theirs = plain(web('social-card-colours.ts'));
    const ours = plain(readFileSync(new URL('./colours.ts', import.meta.url), 'utf8'));
    for (const name of ['mix', 'colourDistance', 'deepen', 'clubInk']) {
      const from = theirs.indexOf(`export function ${name}(`);
      const body = theirs.slice(from, theirs.indexOf(' /** ', from));
      expect(from, name).toBeGreaterThan(-1);
      expect(ours, name).toContain(body.trim());
    }
  });

  it('computes contrast and distance as the standards define them', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#777777', '#777777')).toBe(1);
    expect(colourDistance('#ffffff', '#000000')).toBeCloseTo(100, 0);
    expect(colourDistance('#ff0000', '#ff0000')).toBe(0);
    expect(mix('#000000', '#ffffff', 0.5)).toBe('#808080');
  });

  it("keeps a club's colour when it reads, and deepens one that does not", () => {
    expect(clubInk('#1d4e9e')).toBe('#1d4e9e');
    for (const colour of ['#1d4e9e', '#f5d21c', '#c8102e', '#8ac3ee', '#00a651'])
      expect(contrast(clubInk(colour)!, PAPER.canvas), colour).toBeGreaterThanOrEqual(INK_CONTRAST);
  });

  it('holds no ink for no colour, a malformed one, a placeholder or a kit with no hue', () => {
    for (const colour of [null, undefined, '', 'red', '#fff', '#F5D21C', '#0000ff', '#ff0000'])
      expect(clubInk(colour), String(colour)).toBeNull();
    for (const colour of ['#ffffff', '#000000', '#7a7a7a']) expect(clubInk(colour)).toBeNull();
    expect(looksLikeDefault('#0000ff')).toBe(true);
  });

  it('draws the two sides in their inks, the away side in the page’s when they are too alike', () => {
    expect(sidesOf('#c8102e', '#1d4e9e')).toEqual({
      home: '#c8102e',
      away: '#1d4e9e',
      draw: DRAW_FILL,
      close: false,
    });
    expect(colourDistance('#c8102e', '#d0112b')).toBeLessThan(CLOSE_COLOURS);
    expect(sidesOf('#c8102e', '#d0112b')).toMatchObject({ away: PAPER.text, close: true });
    // Two clubs without a colour are not "alike", and are still told apart.
    expect(sidesOf(null, null)).toMatchObject({
      home: PAPER.text,
      away: PAPER['text-muted'],
      close: false,
    });
  });
});
