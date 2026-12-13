import { readFileSync } from 'node:fs';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MatchdayPreviewFrame, PREVIEW_SETTLED } from './compositions/matchday-preview.tsx';
import { DISCLOSURE, parseClipProps, type ClipLocale } from './props.ts';
import type { Canvas } from './scenes/kit.tsx';
import { ASPECTS, CLIP, type Aspect } from './tokens.ts';

// Every frame is a plain function of the frame number and the props (T-1935),
// so a frame can be drawn to markup here, with no browser, and read.

const FRAMES = CLIP.fps * CLIP.seconds;
const LAST = FRAMES - 1;
const fixture = (locale: ClipLocale = 'en', over: Record<string, unknown> = {}) =>
  parseClipProps({
    ...(JSON.parse(
      readFileSync(new URL('../fixtures/matchday-preview.json', import.meta.url), 'utf8'),
    ) as Record<string, unknown>),
    locale,
    ...over,
  });
const canvas = (frame: number, aspect: Aspect = '9x16'): Canvas => ({
  frame,
  fps: CLIP.fps,
  ...ASPECTS[aspect],
  durationInFrames: FRAMES,
});
const preview = (frame: number, aspect: Aspect = '9x16', locale: ClipLocale = 'en'): string =>
  renderToStaticMarkup(
    createElement(MatchdayPreviewFrame, { canvas: canvas(frame, aspect), props: fixture(locale) }),
  );
/** The words of a frame, tags dropped. */
const words = (markup: string): string => markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const SAMPLED = Array.from({ length: FRAMES / 15 }, (_, i) => i * 15).concat(LAST);

describe('the matchday preview, frame by frame (T-1935)', () => {
  it("shows the stored forecast's three figures, as the card rounds them, with the version", () => {
    for (const aspect of ['9x16', '4x5'] as const) {
      for (const frame of [PREVIEW_SETTLED, 225, LAST]) {
        const text = words(preview(frame, aspect));
        for (const figure of ['24.8', '35.2', '40.0'])
          expect(text, `${aspect} ${frame}`).toContain(figure);
        expect(text).toContain('dixon-coles-elo@0.7.0');
        expect(text).toContain('Computed 13 Nov, 09:55 UK time');
      }
    }
    // Whole shares print without a decimal, as the card prints them.
    const whole = fixture('en');
    whole.prediction.percent = { home: 25, draw: 35, away: 40 };
    const text = words(
      renderToStaticMarkup(
        createElement(MatchdayPreviewFrame, { canvas: canvas(LAST), props: whole }),
      ),
    );
    expect(text).toMatch(/ 25 % .* 35 % .* 40 % /);
  });

  it('counts up to the figures and never past them', { timeout: 60_000 }, () => {
    const shown = (frame: number): number[] =>
      [...words(preview(frame)).matchAll(/ (\d+\.\d) % /g)].map((m) => Number(m[1]));
    let before = shown(0);
    expect(before).toEqual([0, 0, 0]);
    for (let frame = 99; frame <= PREVIEW_SETTLED; frame += 2) {
      const now = shown(frame);
      now.forEach((value, i) => expect(value).toBeGreaterThanOrEqual(before[i]!));
      before = now;
    }
    expect(before).toEqual([24.8, 35.2, 40]);
  });

  it('is a whole poster on its first frame: the teams, the competition, the kick-off, whose forecast', () => {
    for (const aspect of ['9x16', '4x5'] as const) {
      const markup = preview(0, aspect);
      const text = words(markup);
      for (const part of [
        'STADIOMIND',
        'MODEL FORECAST',
        'Persian Gulf Pro League · Matchweek 13',
        'Kheybar Khorramabad',
        'Esteghlal',
        'Thu 19 Nov · 13:00 UK time',
        '06:00:00',
        'dixon-coles-elo@0.7.0',
        DISCLOSURE.en,
      ])
        expect(text, part).toContain(part);
      // The bar is still to come: its block is there, unseen.
      expect(markup).toMatch(/opacity:0;transform:translateY\(36px\)/);
    }
  });

  it('gives the same frames for the same props, twice', () => {
    for (const frame of SAMPLED) expect(preview(frame)).toBe(preview(frame));
    expect(preview(100)).not.toBe(preview(101));
  });

  it('draws a Persian frame right to left in Vazirmatn, with logical properties only', () => {
    for (const frame of [0, 225, LAST]) {
      const markup = preview(frame, '9x16', 'fa');
      expect(markup.slice(0, 600)).toMatch(/^<div style="[^"]*" dir="rtl" lang="fa">/);
      expect(markup).toContain('font-family:Vazirmatn');
      const text = words(markup);
      expect(text).toContain('خیبر خرم‌آباد');
      expect(text).toContain('پیش‌بینی مدل آماری');
      expect(text).toContain(DISCLOSURE.fa);
    }
    expect(words(preview(LAST, '9x16', 'fa'))).toContain('۴۰٫۰');
    // No physical side in any style, in either language (rule 7). AbsoluteFill's
    // own `left:0;right:0` pins the frame to both edges and mirrors as itself.
    for (const locale of ['en', 'fa'] as const) {
      for (const frame of SAMPLED) {
        const styles = [...preview(frame, '4x5', locale).matchAll(/style="([^"]*)"/g)]
          .slice(1)
          .map((m) => m[1]!);
        for (const style of styles)
          expect(style).not.toMatch(
            /(^|;)(left|right|(margin|padding|border)-(left|right)[a-z-]*):|text-align:(left|right)|float:/,
          );
      }
    }
  });

  it('holds no word of another prediction product on any frame (rule 6)', () => {
    const other =
      /communit|consensus|crowd|founder|analys|expert|tipster|\btips?\b|\bpicks?\b|\bodds\b|\bbet|جامعه|کاربران|تحلیل|بنیان‌گذار|شرط/i;
    for (const locale of ['en', 'fa'] as const)
      for (const aspect of ['9x16', '4x5'] as const)
        for (const frame of SAMPLED)
          expect(words(preview(frame, aspect, locale))).not.toMatch(other);
  });

  it('draws no picture: no image, no address, on any frame (D-454 point 5)', () => {
    for (const locale of ['en', 'fa'] as const)
      for (const frame of SAMPLED)
        expect(preview(frame, '9x16', locale)).not.toMatch(
          /<img|<image|<video|<iframe|<object|url\(|https?:|background-image|src=|href=/i,
        );
  });

  it("paints a club's colour on its mark and its share of the bar, and the slate without one", () => {
    const coloured = fixture('en');
    coloured.home.colour = '#1d4e9e';
    const markup = renderToStaticMarkup(
      createElement(MatchdayPreviewFrame, { canvas: canvas(LAST), props: coloured }),
    );
    // The mark (white text reads on this blue) and the bar's home segment.
    expect(markup).toMatch(/border-radius:50%;[^"]*background:#1d4e9e;color:#ffffff/);
    expect(markup.match(/background:#1d4e9e/g)!.length).toBeGreaterThanOrEqual(3);
    // The away side's stored colour is a pure blue, a placeholder (D-420): the Night slate.
    expect(markup).toMatch(/border-radius:50%;[^"]*background:#2a3037;color:#eef0f1/);
  });
});
